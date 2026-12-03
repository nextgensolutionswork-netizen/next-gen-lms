'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  Server,
  Plus,
  Search,
  CheckCircle2,
  AlertTriangle,
  Download,
  Copy,
  Check,
  Eye,
  EyeOff,
  Edit3,
  Trash2,
  Wifi,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Pagination, paginateItems } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { useAuth } from '@/components/providers/auth-provider';
import { store } from '@/lib/services/data-store';
import {
  getSapSystems,
  getSapAllocations,
  provisionSapAccess,
  revokeSapAccess,
  resetSapPassword,
  testSapConnection,
  generateSapGuiShortcutContent,
  createSapServerSystem,
  updateSapServerSystem,
  deleteSapServerSystem,
  logSapCredentialAccess,
  revealSapCredentials,
  getEffectiveSapAllocationStatus,
  isAllocationMatchingFilter,
  getSapAllocationStatusCounts,
  getSystemCapacityMetrics,
} from '@/lib/services/sap-lab-service';
import {
  canActorAccessSapAllocation,
  canActorRevealSapCredentials,
  generateSecureSapPassword,
  generateUniqueSapUserId,
} from '@/lib/services/sap-entitlement-service';
import { isEffectiveActiveSapStatus } from '@/lib/utils/sap-server-status';
import {
  addCalendarMonthsYmd,
  getSapServerTypeLabel,
  SAP_SERVER_PRICING,
  type SapServerTypeCode,
} from '@/lib/utils/payment-categories';
import { getTodayInInstituteTimezone } from '@/lib/utils/schedule-date';
import { SapServerAllocation, SapServerSystem, Student } from '@/types';
import { formatDate } from '@/lib/utils/formatters';

export default function SapServersPage() {
  const { user, role, isLoading: authLoading, hasPermission } = useAuth();
  const [systems, setSystems] = React.useState<SapServerSystem[]>([]);
  const [allocations, setAllocations] = React.useState<SapServerAllocation[]>([]);
  const [eligibleStudents, setEligibleStudents] = React.useState<Student[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'All' | 'Pending Allocation' | 'Active' | 'Expired' | 'Revoked'>('All');
  const [now, setNow] = React.useState<Date>(() => new Date());

  // Dynamic status refresh on interval (30s) and window focus / visibility change
  React.useEffect(() => {
    const updateTime = () => setNow(new Date());
    const timer = setInterval(updateTime, 30_000);
    window.addEventListener('focus', updateTime);
    document.addEventListener('visibilitychange', updateTime);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', updateTime);
      document.removeEventListener('visibilitychange', updateTime);
    };
  }, []);

  const [isProvisionModalOpen, setIsProvisionModalOpen] = React.useState(false);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const [revealedPasswords, setRevealedPasswords] = React.useState<Record<string, string>>({});

  // Confirmation modal state for revocation
  const [revokeModalAlloc, setRevokeModalAlloc] = React.useState<SapServerAllocation | null>(null);

  // Allocate & Activate modal state (Pending Allocation -> Active – Complimentary)
  const [activateAlloc, setActivateAlloc] = React.useState<SapServerAllocation | null>(null);
  const [activateUserId, setActivateUserId] = React.useState('');
  const [activatePassword, setActivatePassword] = React.useState('');
  const [activateShowPwd, setActivateShowPwd] = React.useState(false);
  const [activateDate, setActivateDate] = React.useState(() => getTodayInInstituteTimezone());
  const [activateProvRef, setActivateProvRef] = React.useState('');
  const [activateConfirmed, setActivateConfirmed] = React.useState(false);
  const [activateError, setActivateError] = React.useState<string | null>(null);
  const [isActivating, setIsActivating] = React.useState(false);

  // Paid Renewal modal state
  const [renewAlloc, setRenewAlloc] = React.useState<SapServerAllocation | null>(null);
  const [renewVerifiedPayments, setRenewVerifiedPayments] = React.useState<any[]>([]);
  const [renewSelectedPaymentId, setRenewSelectedPaymentId] = React.useState('');
  const [renewProvRef, setRenewProvRef] = React.useState('');
  const [renewLoadingPayments, setRenewLoadingPayments] = React.useState(false);
  const [renewError, setRenewError] = React.useState<string | null>(null);
  const [isRenewing, setIsRenewing] = React.useState(false);

  // Manual SU01 Password Reset confirmation modal state
  const [resetModalAlloc, setResetModalAlloc] = React.useState<SapServerAllocation | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = React.useState('');
  const [resetShowPwd, setResetShowPwd] = React.useState(false);
  const [resetProvRef, setResetProvRef] = React.useState('');
  const [resetConfirmed, setResetConfirmed] = React.useState(false);
  const [resetError, setResetError] = React.useState<string | null>(null);
  const [isResetting, setIsResetting] = React.useState(false);

  const isStudent = role === 'student';
  const canManage = hasPermission('batches:write') || role === 'admin' || role === 'super_admin';
  const canAllocateAndActivate = canManage || role === 'support';
  const canResetPassword = canManage || role === 'support';
  const canRenewPaid = canManage || role === 'support';

  // Current student resolution
  const currentStudent = React.useMemo(() => {
    if (!isStudent) return null;
    const pool = eligibleStudents.length > 0 ? eligibleStudents : store.students;
    return pool.find((s) => s.user_id === user?.id || s.email === user?.email) || null;
  }, [isStudent, user, eligibleStudents]);

  // Dynamic actor resolution (no hardcoded IDs)
  const currentActorId = React.useMemo(() => {
    return (
      user?.id ||
      store.users.find((u) => u.role === 'super_admin' || u.role === 'admin')?.id ||
      store.users[0]?.id ||
      ''
    );
  }, [user]);

  // Role-, tenant-, and institute-based password access verification
  const canRevealPassword = React.useCallback(
    (alloc: SapServerAllocation) => {
      return canActorRevealSapCredentials(
        user ? { ...user, role: role || user.role } : null,
        alloc,
        currentStudent
      );
    },
    [user, role, currentStudent]
  );

  // Form State
  const [selectedStudentId, setSelectedStudentId] = React.useState('');
  const [selectedSystemId, setSelectedSystemId] = React.useState('');
  const [customClient, setCustomClient] = React.useState('800');
  const [validMonths, setValidMonths] = React.useState(3);
  const [customUserId, setCustomUserId] = React.useState('');
  const [customPassword, setCustomPassword] = React.useState('');
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [statusMessage, setStatusMessage] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [testingSysId, setTestingSysId] = React.useState<string | null>(null);

  // Initial student and system selections are initialized from store

  // Server Infrastructure Management Form State
  const [isServerModalOpen, setIsServerModalOpen] = React.useState(false);
  const [editingServer, setEditingServer] = React.useState<SapServerSystem | null>(null);
  const [serverName, setServerName] = React.useState('');
  const [serverSid, setServerSid] = React.useState('');
  const [serverInstance, setServerInstance] = React.useState('00');
  const [serverHost, setServerHost] = React.useState('');
  const [serverRouter, setServerRouter] = React.useState('');
  const [serverDefaultClient, setServerDefaultClient] = React.useState('800');
  const [serverDescription, setServerDescription] = React.useState('');
  const [serverStatus, setServerStatus] = React.useState<'Online' | 'Maintenance' | 'Offline'>('Online');
  const [serverError, setServerError] = React.useState<string | null>(null);

  const refreshData = React.useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [sysResult, allocRes, stuRes] = await Promise.all([
        getSapSystems(),
        fetch('/api/academics/sap-allocations', { credentials: 'same-origin' }),
        isStudent ? Promise.resolve(null) : fetch('/api/students', { credentials: 'same-origin' }),
      ]);

      setSystems(sysResult);
      if (sysResult.length > 0) {
        setSelectedSystemId((prev) => prev || sysResult[0].id);
      }

      if (!allocRes.ok) {
        const errBody = await allocRes.json().catch(() => ({}));
        throw new Error(errBody.error || `Failed to load SAP allocations (HTTP ${allocRes.status}).`);
      }
      const allocData = await allocRes.json();
      if (!allocData.success || !Array.isArray(allocData.allocations)) {
        throw new Error(allocData.error || 'Invalid SAP allocations response.');
      }
      setAllocations(allocData.allocations);

      if (stuRes) {
        if (stuRes.ok) {
          const stuData = await stuRes.json().catch(() => ({}));
          const list = Array.isArray(stuData.students)
            ? stuData.students
            : Array.isArray(stuData.data)
            ? stuData.data
            : [];
          setEligibleStudents(list);
          if (list.length > 0) {
            setSelectedStudentId((prev) => prev || list[0].id);
          }
        }
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load authoritative SAP server data.');
    } finally {
      setIsLoading(false);
    }
  }, [isStudent]);

  React.useEffect(() => {
    if (authLoading) return;
    if (!user) {
      const timer = setTimeout(() => {
        setIsLoading(false);
        setLoadError('Authentication session required to load SAP server infrastructure.');
      }, 0);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(() => {
      void refreshData();
    }, 0);
    return () => clearTimeout(timer);
  }, [authLoading, user, refreshData]);

  const handleTestConnection = async (sys: SapServerSystem) => {
    setTestingSysId(sys.id);
    try {
      const res = await testSapConnection(sys.id);
      setStatusMessage({
        type: res.success ? 'success' : 'error',
        text: res.message,
      });
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Connection test failed' });
    } finally {
      setTestingSysId(null);
    }
  };

  const handleResetPassword = (alloc: SapServerAllocation) => {
    if (!canResetPassword) return;
    setResetModalAlloc(alloc);
    setResetPasswordInput('');
    setResetShowPwd(false);
    setResetProvRef('');
    setResetConfirmed(false);
    setResetError(null);
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetModalAlloc || !canResetPassword) return;
    setResetError(null);
    if (resetPasswordInput.trim().length < 6) {
      setResetError('Enter the updated SAP password (minimum 6 characters) set in SAP GUI / SU01.');
      return;
    }
    if (resetProvRef.trim().length < 3) {
      setResetError('Enter the SAP SU01 reset confirmation reference.');
      return;
    }
    if (!resetConfirmed) {
      setResetError('Please confirm that the actual SAP account password was changed in SAP GUI / SU01.');
      return;
    }
    setIsResetting(true);
    try {
      await resetSapPassword(resetModalAlloc.id, resetPasswordInput.trim(), currentActorId, {
        sapResetConfirmed: true,
        provisioningReference: resetProvRef.trim(),
      });
      setStatusMessage({
        type: 'success',
        text: `SAP password reset confirmed and synced for ${resetModalAlloc.student_name} (${resetModalAlloc.sap_user_id}).`,
      });
      setResetModalAlloc(null);
      setResetPasswordInput('');
      refreshData();
    } catch (err: any) {
      setResetError(err?.message || 'Failed to confirm SAP password reset.');
    } finally {
      setIsResetting(false);
    }
  };

  const togglePasswordVisibility = async (allocId: string) => {
    const isCurrentlyRevealed = Boolean(revealedPasswords[allocId]);
    if (isCurrentlyRevealed) {
      setRevealedPasswords((prev) => {
        const next = { ...prev };
        delete next[allocId];
        return next;
      });
      return;
    }
    try {
      const creds = await revealSapCredentials(allocId);
      setRevealedPasswords((prev) => ({ ...prev, [allocId]: creds.sap_password }));
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Unable to reveal SAP credentials.' });
    }
  };

  const handleCopy = async (text: string, key: string, alloc?: SapServerAllocation, isPassword?: boolean) => {
    if (alloc && !canRevealPassword(alloc)) {
      setStatusMessage({ type: 'error', text: 'You are not authorized to copy student credentials.' });
      return;
    }
    let valueToCopy = text;
    if (alloc && isPassword) {
      try {
        const creds = await revealSapCredentials(alloc.id);
        valueToCopy = creds.sap_password;
      } catch (err: any) {
        setStatusMessage({ type: 'error', text: err?.message || 'Unable to retrieve SAP password.' });
        return;
      }
    } else if (alloc) {
      logSapCredentialAccess(alloc.id, 'COPY_USER_ID', currentActorId).catch((err) => {
        console.warn('Failed to record audit log for credential copy:', err);
      });
    }
    navigator.clipboard.writeText(valueToCopy);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleDownloadShortcut = (alloc: SapServerAllocation) => {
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

  const handleProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setErrorMessage(null);

    const targetStudentId = selectedStudentId || eligibleStudents[0]?.id;
    const targetSystemId = selectedSystemId || systems[0]?.id;

    if (!targetStudentId) {
      setErrorMessage('No enrolled student found to allocate access. Please enroll students first.');
      return;
    }
    if (!targetSystemId) {
      setErrorMessage('No SAP server system available. Please configure an SAP server endpoint first.');
      return;
    }

    // Verify system capacity
    const targetSys = systems.find((s) => s.id === targetSystemId);
    if (!targetSys) {
      setErrorMessage('Selected SAP server system is invalid or no longer exists.');
      return;
    }
    const activeSysCount = allocations.filter((a) => a.system_id === targetSystemId && a.status === 'Active').length;
    const targetCapacity = (targetSys as any)?.capacity || 50;
    if (activeSysCount >= targetCapacity) {
      setErrorMessage(`SAP Server ${targetSys.sid} is at maximum capacity (${targetCapacity} users). Please extend system quota or select another server.`);
      return;
    }

    try {
      await provisionSapAccess(
        {
          student_id: targetStudentId,
          system_id: targetSystemId,
          client_number: customClient,
          valid_months: validMonths,
          sap_user_id: customUserId.trim() || undefined,
          sap_password: customPassword.trim() || undefined,
        },
        currentActorId
      );
      setIsProvisionModalOpen(false);
      setCustomUserId('');
      setCustomPassword('');
      setStatusMessage({ type: 'success', text: 'SAP Sandbox credentials generated and activated.' });
      refreshData();
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to provision access');
    }
  };

  const openAllocateActivateModal = (alloc: SapServerAllocation) => {
    setActivateAlloc(alloc);
    setActivateUserId(
      alloc.sap_user_id && alloc.sap_user_id !== 'PENDING'
        ? alloc.sap_user_id
        : generateUniqueSapUserId(alloc.student_name, alloc.sid, allocations)
    );
    setActivatePassword(generateSecureSapPassword());
    setActivateShowPwd(false);
    setActivateDate(getTodayInInstituteTimezone());
    setActivateProvRef('');
    setActivateConfirmed(false);
    setActivateError(null);
  };

  const handleConfirmAllocateActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activateAlloc || !canAllocateAndActivate) return;
    setActivateError(null);

    if (!activateUserId.trim() || activateUserId.trim().toUpperCase() === 'PENDING') {
      setActivateError('Please enter a valid SAP User ID (cannot be PENDING).');
      return;
    }
    if (!activatePassword.trim() || activatePassword.trim().length < 6) {
      setActivateError('SAP Password must be at least 6 characters.');
      return;
    }
    if (!activateProvRef.trim() || activateProvRef.trim().length < 3) {
      setActivateError('Provisioning reference is required (minimum 3 characters).');
      return;
    }
    if (!activateConfirmed) {
      setActivateError('Please confirm that the SAP account has been created on the target SAP system.');
      return;
    }

    setIsActivating(true);
    try {
      const res = await fetch('/api/academics/sap-allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'confirm_provisioning',
          allocationId: activateAlloc.id,
          sap_provisioned_confirmed: true,
          provisioning_reference: activateProvRef.trim(),
          activation_date: activateDate,
          sap_user_id: activateUserId.trim(),
          sap_password: activatePassword.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Activation failed (HTTP ${res.status}).`);
      }
      setActivateAlloc(null);
      setStatusMessage({
        type: 'success',
        text: `SAP access activated for ${activateAlloc.student_name} (${activateAlloc.sid}) — Active – Complimentary.`,
      });
      void refreshData();
    } catch (err: any) {
      setActivateError(err?.message || 'Failed to activate SAP allocation.');
    } finally {
      setIsActivating(false);
    }
  };

  const openRenewModal = async (alloc: SapServerAllocation) => {
    setRenewAlloc(alloc);
    setRenewError(null);
    setRenewProvRef(alloc.provisioning_reference || '');
    setRenewSelectedPaymentId('');
    setRenewVerifiedPayments([]);
    setRenewLoadingPayments(true);
    try {
      const res = await fetch(`/api/academics/sap-allocations?eligiblePaymentsFor=${encodeURIComponent(alloc.id)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      const list: any[] = Array.isArray(json.payments) ? json.payments : [];
      setRenewVerifiedPayments(list);
      if (list.length > 0) {
        setRenewSelectedPaymentId(list[0].id);
      }
    } catch {
      setRenewVerifiedPayments([]);
    } finally {
      setRenewLoadingPayments(false);
    }
  };

  const handleConfirmRenew = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewAlloc || !canRenewPaid) return;
    setRenewError(null);
    if (!renewSelectedPaymentId) {
      setRenewError('A verified Server Fee payment (₹1,000) is required before renewing SAP access.');
      return;
    }
    setIsRenewing(true);
    try {
      const res = await fetch('/api/academics/sap-allocations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'renew_allocation',
          allocationId: renewAlloc.id,
          paymentId: renewSelectedPaymentId,
          provisioning_reference: renewProvRef.trim() || undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Renewal failed (HTTP ${res.status}).`);
      }
      setRenewAlloc(null);
      setStatusMessage({
        type: 'success',
        text: `Paid SAP renewal applied for ${renewAlloc.student_name} (${renewAlloc.sid}).`,
      });
      void refreshData();
    } catch (err: any) {
      setRenewError(err?.message || 'Failed to renew SAP allocation.');
    } finally {
      setIsRenewing(false);
    }
  };

  const confirmRevoke = async () => {
    if (!revokeModalAlloc || !canManage) return;
    try {
      await revokeSapAccess(revokeModalAlloc.id, currentActorId);
      setStatusMessage({ type: 'success', text: `SAP Access revoked for ${revokeModalAlloc.student_name}.` });
      setRevokeModalAlloc(null);
      refreshData();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Failed to revoke access' });
    }
  };

  // Server Management Handlers
  const openAddServerModal = () => {
    setEditingServer(null);
    setServerName('');
    setServerSid('');
    setServerInstance('00');
    setServerHost('');
    setServerRouter('');
    setServerDefaultClient('800');
    setServerDescription('');
    setServerStatus('Online');
    setServerError(null);
    setIsServerModalOpen(true);
  };

  const openEditServerModal = (sys: SapServerSystem) => {
    setEditingServer(sys);
    setServerName(sys.system_name);
    setServerSid(sys.sid);
    setServerInstance(sys.instance_number);
    setServerHost(sys.server_host || (sys as any).ip_or_host || '');
    setServerRouter(sys.sap_router || '');
    setServerDefaultClient(sys.default_client);
    setServerDescription(sys.description);
    setServerStatus(sys.status);
    setServerError(null);
    setIsServerModalOpen(true);
  };

  const handleSaveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setServerError(null);

    if (!serverName.trim() || !serverSid.trim() || !serverHost.trim()) {
      setServerError('Please provide System Name, SID (3 letters), and Server Host.');
      return;
    }

    try {
      if (editingServer) {
        await updateSapServerSystem(
          editingServer.id,
          {
            system_name: serverName.trim(),
            sid: serverSid.toUpperCase().trim(),
            instance_number: serverInstance.trim() || '00',
            server_host: serverHost.trim(),
            sap_router: serverRouter.trim() || undefined,
            default_client: serverDefaultClient.trim() || '800',
            description: serverDescription.trim(),
            status: serverStatus,
          },
          currentActorId
        );
        setStatusMessage({ type: 'success', text: `SAP System ${serverSid.toUpperCase()} updated successfully.` });
      } else {
        await createSapServerSystem(
          {
            system_name: serverName.trim(),
            sid: serverSid.toUpperCase().trim(),
            instance_number: serverInstance.trim() || '00',
            server_host: serverHost.trim(),
            sap_router: serverRouter.trim() || undefined,
            default_client: serverDefaultClient.trim() || '800',
            description: serverDescription.trim(),
            status: serverStatus,
          },
          currentActorId
        );
        setStatusMessage({ type: 'success', text: `New SAP System ${serverSid.toUpperCase()} configured and available.` });
      }
      setIsServerModalOpen(false);
      refreshData();
    } catch (err: any) {
      setServerError(err.message || 'Failed to save SAP Server System');
    }
  };

  const handleDeleteServer = async (sys: SapServerSystem) => {
    if (!canManage) return;
    if (!window.confirm(`Are you sure you want to delete SAP Server System ${sys.sid} (${sys.system_name})?`)) {
      return;
    }
    try {
      await deleteSapServerSystem(sys.id, currentActorId);
      setStatusMessage({ type: 'success', text: `SAP System ${sys.sid} deleted.` });
      refreshData();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err.message || 'Failed to delete server system' });
    }
  };

  // Scoped allocations
  const scopedAllocations = React.useMemo(() => {
    const actor = user ? { ...user, role: role || user.role } : null;
    return allocations.filter((a) => canActorAccessSapAllocation(actor, a, currentStudent));
  }, [allocations, user, role, currentStudent]);

  // Unified status counts using authoritative effective-status calculation
  const statusCounts = React.useMemo(() => {
    return getSapAllocationStatusCounts(scopedAllocations, { referenceDate: now });
  }, [scopedAllocations, now]);

  const filteredAllocations = React.useMemo(() => {
    return scopedAllocations.filter((alloc) => {
      if (!isAllocationMatchingFilter(alloc, statusFilter, { referenceDate: now })) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          alloc.student_name.toLowerCase().includes(q) ||
          alloc.sap_user_id.toLowerCase().includes(q) ||
          alloc.admission_number.toLowerCase().includes(q) ||
          alloc.system_name.toLowerCase().includes(q) ||
          alloc.sid.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scopedAllocations, statusFilter, search, now]);

  const { page, pageSize, setPage, setPageSize, resetPage } = usePagination();
  const isFirstSapFilterRun = React.useRef(true);
  React.useEffect(() => {
    if (isFirstSapFilterRun.current) {
      isFirstSapFilterRun.current = false;
      return;
    }
    resetPage();
  }, [statusFilter, search, resetPage]);
  const pagedAllocations = React.useMemo(
    () => paginateItems(filteredAllocations, page, pageSize),
    [filteredAllocations, page, pageSize]
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2">
            <div className="h-8 w-8 rounded-lg bg-[#0A6ED1] text-white flex items-center justify-center">
              <Server className="h-4 w-4" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {isStudent ? 'My SAP Server Sandbox' : 'SAP Server Management & Sandbox Allocations'}
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {isStudent
              ? 'Your dedicated SAP GUI logon parameters, sandbox credentials, and 1-click shortcut launcher.'
              : 'Provision, monitor, and revoke enterprise SAP S/4HANA sandboxes for enrolled students with automated SAP GUI shortcut generation.'}
          </p>
        </div>

        {canManage && (
          <div className="flex items-center space-x-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openAddServerModal}
              className="text-xs flex items-center space-x-1 border-blue-200 text-blue-700 hover:bg-blue-50"
            >
              <Server className="h-4 w-4" />
              <span>Add SAP Server</span>
            </Button>
            <Button
              type="button"
              variant="sap"
              size="sm"
              onClick={() => {
                setErrorMessage(null);
                if (!selectedStudentId && eligibleStudents.length > 0) {
                  setSelectedStudentId(eligibleStudents[0].id);
                }
                if (!selectedSystemId && systems.length > 0) {
                  setSelectedSystemId(systems[0].id);
                }
                setIsProvisionModalOpen(true);
              }}
              className="text-xs flex items-center space-x-1"
            >
              <Plus className="h-4 w-4" />
              <span>Provision Sandbox Access</span>
            </Button>
          </div>
        )}
      </div>

      {statusMessage && (
        <div
          className={`p-3 rounded-lg text-xs font-semibold flex items-center justify-between ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          <div className="flex items-center space-x-2">
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          <button onClick={() => setStatusMessage(null)} className="text-slate-400 hover:text-slate-600 text-xs ml-4">
            Dismiss
          </button>
        </div>
      )}

      {/* SAP Systems Infrastructure Status Cards (Visible to Faculty / Admin) */}
      {!isStudent && (
        <>
          {isLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[0, 1].map((idx) => (
                <Card key={idx} className="p-4 animate-pulse">
                  <div className="h-4 w-24 bg-slate-200 rounded mb-2" />
                  <div className="h-5 w-48 bg-slate-200 rounded mb-1" />
                  <div className="h-3 w-36 bg-slate-100 rounded mb-4" />
                  <div className="h-2 w-full bg-slate-100 rounded" />
                </Card>
              ))}
            </div>
          ) : loadError ? (
            <Card className="border border-rose-200 bg-rose-50/70 p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start space-x-3">
                  <AlertTriangle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="font-bold text-rose-900 text-sm">Failed to Load SAP Server Infrastructure</h3>
                    <p className="text-xs text-rose-700 mt-1">{loadError}</p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void refreshData()}
                  className="text-xs border-rose-300 text-rose-800 hover:bg-rose-100 shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
                  Retry
                </Button>
              </div>
            </Card>
          ) : systems.length === 0 ? (
            <Card className="border-dashed border-2 border-slate-200 p-8 text-center bg-slate-50/50">
              <div className="max-w-md mx-auto space-y-3">
                <div className="h-10 w-10 rounded-full bg-blue-100 text-[#0A6ED1] flex items-center justify-center mx-auto">
                  <Server className="h-5 w-5" />
                </div>
                <h3 className="font-bold text-slate-800 text-sm">No SAP Server Infrastructure Configured</h3>
                <p className="text-xs text-slate-500">
                  No enterprise SAP S/4HANA or ECC servers are currently registered. Register an SAP host endpoint to start provisioning student sandboxes.
                </p>
                {canManage && (
                  <Button
                    type="button"
                    size="sm"
                    variant="sap"
                    onClick={openAddServerModal}
                    className="text-xs"
                  >
                    <Plus className="h-4 w-4 mr-1" />
                    Add First SAP Server
                  </Button>
                )}
              </div>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {systems.map((sys) => {
            const metrics = getSystemCapacityMetrics(allocations, sys.id, (sys as any).capacity || 50, { referenceDate: now });
            return (
              <Card key={sys.id} className="hover:border-[#0A6ED1] transition-all flex flex-col justify-between">
                <CardContent className="p-4 space-y-3">
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 bg-blue-100 px-2 py-0.5 rounded">
                        SID: {sys.sid} ({sys.instance_number})
                      </span>
                      <h3 className="font-bold text-slate-900 text-sm mt-1">{sys.system_name}</h3>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {sys.server_host || (sys as any).ip_or_host}
                      </p>
                    </div>
                    <Badge
                      variant={
                        sys.status === 'Online'
                          ? 'success'
                          : sys.status === 'Maintenance'
                          ? 'warning'
                          : 'destructive'
                      }
                    >
                      {sys.status}
                    </Badge>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <div className="flex justify-between text-xs text-slate-600">
                      <span>Active Entitlements:</span>
                      <span className="font-semibold text-slate-900">
                        {metrics.activeCount} / {metrics.maxCapacity} trainees ({metrics.usagePercent}%)
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span>Provisioned Accounts:</span>
                      <span className="font-medium text-slate-700">
                        {metrics.provisionedCount} provisioned {metrics.expiredCount > 0 ? `(${metrics.expiredCount} expired)` : ''}
                      </span>
                    </div>
                    <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          metrics.usagePercent > 90 ? 'bg-rose-500' : metrics.usagePercent > 75 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, metrics.usagePercent)}%` }}
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-end space-x-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleTestConnection(sys)}
                      disabled={testingSysId === sys.id}
                      className="text-[11px] h-6 px-2 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                      title="Ping RFC / CPIC Server Port"
                    >
                      {testingSysId === sys.id ? (
                        <RefreshCw className="h-3 w-3 mr-1 animate-spin text-emerald-600" />
                      ) : (
                        <Wifi className="h-3 w-3 mr-1 text-emerald-600" />
                      )}
                      <span>{testingSysId === sys.id ? 'Pinging...' : 'Ping'}</span>
                    </Button>
                    {canManage && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openEditServerModal(sys)}
                          className="text-[11px] h-6 px-2 text-slate-600 hover:text-slate-900"
                          title="Edit SAP Server Endpoint"
                        >
                          <Edit3 className="h-3 w-3 mr-1" />
                          <span>Edit</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleDeleteServer(sys)}
                          className="text-[11px] h-6 px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                          title="Delete SAP Server Endpoint"
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </>
  )}

      {/* Filters and Search Bar */}
      <Card className="p-4">
        <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
          <div className="relative w-full sm:w-80">
            <Search className="h-4 w-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search by student, admission #, user ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]"
            />
          </div>

          <div className="flex items-center space-x-1.5 w-full sm:w-auto overflow-x-auto">
            {(
              [
                { id: 'All', label: `All (${statusCounts.all})` },
                { id: 'Pending Allocation', label: `Pending (${statusCounts.pendingAllocation})` },
                { id: 'Active', label: `Active (${statusCounts.active})` },
                { id: 'Expired', label: `Expired (${statusCounts.expired})` },
                { id: 'Revoked', label: `Revoked (${statusCounts.revoked})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                  statusFilter === tab.id
                    ? 'bg-[#0A6ED1] text-white shadow-xs'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </Card>

      {/* Student Enrollment Profile Notice */}
      {isStudent && !currentStudent && (
        <Card className="p-8 text-center border-dashed border-amber-200 bg-amber-50/50">
          <AlertTriangle className="h-10 w-10 text-amber-500 mx-auto mb-2" />
          <h3 className="font-semibold text-slate-800 text-sm">Student Enrollment Profile Not Linked</h3>
          <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto">
            No enrolled student record is linked to your account ({user?.email}). Please contact your institute administrator.
          </p>
        </Card>
      )}

      {/* Trainee SAP Allocations Table */}
      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-12 text-center text-xs text-slate-500">
              Loading authoritative SAP server allocations...
            </div>
          ) : loadError ? (
            <div className="p-12 text-center">
              <AlertTriangle className="h-10 w-10 text-rose-500 mx-auto mb-2" />
              <p className="text-xs font-semibold text-rose-700">{loadError}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refreshData()}>
                Retry
              </Button>
            </div>
          ) : filteredAllocations.length === 0 ? (
            <div className="p-12 text-center">
              <Server className="h-10 w-10 text-slate-300 mx-auto mb-2" />
              <p className="text-xs text-slate-500 italic">
                {isStudent
                  ? 'No active SAP sandbox credentials allocated yet. Contact your administrator.'
                  : 'No SAP allocations found matching your search criteria.'}
              </p>
            </div>
          ) : (
            <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-100 font-semibold">
                  <tr>
                    <th className="px-4 py-3">Trainee / Admission</th>
                    <th className="px-4 py-3">SAP System (SID)</th>
                    <th className="px-4 py-3">Client</th>
                    <th className="px-4 py-3">SAP User ID</th>
                    <th className="px-4 py-3">Password</th>
                    <th className="px-4 py-3">Validity Window</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedAllocations.items.map((alloc) => {
                    const isAllowedToView = canRevealPassword(alloc);
                    const isRevealed = isAllowedToView && Boolean(revealedPasswords[alloc.id]);
                    const effectiveStatus = getEffectiveSapAllocationStatus(alloc, { referenceDate: now });
                    const isExpired = effectiveStatus === 'Expired';

                    return (
                      <tr key={alloc.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3">
                          <p className="font-bold text-slate-800">{alloc.student_name}</p>
                          <p className="text-[10px] text-slate-400">{alloc.admission_number}</p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-800">{alloc.sid} ({alloc.instance_number})</p>
                          <p className="text-[10px] text-slate-500">{alloc.course_name}</p>
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-slate-700">{alloc.client_number}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center space-x-1 font-mono font-bold text-[#0A6ED1]">
                            <span>{alloc.sap_user_id}</span>
                            <button
                              onClick={() => handleCopy(alloc.sap_user_id, `usr-${alloc.id}`, alloc, false)}
                              className="text-slate-400 hover:text-slate-600 p-0.5"
                              title="Copy User ID"
                            >
                              {copiedKey === `usr-${alloc.id}` ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center space-x-1 font-mono text-slate-600">
                            <span>{isRevealed ? revealedPasswords[alloc.id] : '••••••••'}</span>
                            {isAllowedToView ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => togglePasswordVisibility(alloc.id)}
                                  className="text-slate-400 hover:text-slate-600 p-0.5 ml-1"
                                  title={isRevealed ? 'Hide Password' : 'Click to Reveal Password'}
                                >
                                  {isRevealed ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(alloc.sap_password, `pwd-${alloc.id}`, alloc, true)}
                                  className="text-slate-400 hover:text-slate-600 p-0.5"
                                  title="Copy Password"
                                >
                                  {copiedKey === `pwd-${alloc.id}` ? (
                                    <Check className="h-3 w-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                              </>
                            ) : (
                              <span className="text-[10px] text-slate-400 italic ml-1 select-none">(Masked)</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {alloc.status === 'Pending Allocation' || !alloc.valid_from || !alloc.valid_to ? (
                            <span className="text-[11px] text-slate-400 italic">Not Activated</span>
                          ) : (
                            <p className="text-[11px]">
                              {formatDate(alloc.valid_from)} &rarr;{' '}
                              <strong className={isExpired ? 'text-rose-600' : 'text-slate-800'}>
                                {formatDate(alloc.valid_to)}
                              </strong>
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            variant={
                              isEffectiveActiveSapStatus(effectiveStatus)
                                ? 'success'
                                : effectiveStatus === 'Pending Allocation' || effectiveStatus === 'Expired'
                                ? 'warning'
                                : effectiveStatus === 'Future'
                                ? 'outline'
                                : 'destructive'
                            }
                          >
                            {alloc.status === 'Active – Complimentary' || alloc.status === 'Active – Paid'
                              ? alloc.status
                              : effectiveStatus}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end space-x-1.5">
                            {alloc.status === 'Pending Allocation' ? (
                              canAllocateAndActivate && (
                                <Button
                                  type="button"
                                  variant="sap"
                                  size="sm"
                                  onClick={() => openAllocateActivateModal(alloc)}
                                  className="text-[11px] h-7 px-2.5 whitespace-nowrap"
                                >
                                  <CheckCircle2 className="h-3 w-3 mr-1" />
                                  <span>Allocate &amp; Activate</span>
                                </Button>
                              )
                            ) : (
                              <>
                                {isEffectiveActiveSapStatus(effectiveStatus) && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleDownloadShortcut(alloc)}
                                    className="text-[11px] h-7 px-2 border-blue-200 text-blue-700 hover:bg-blue-50"
                                    title="Download 1-Click SAP GUI Shortcut (.sap file)"
                                  >
                                    <Download className="h-3 w-3 mr-1" />
                                    <span>Shortcut</span>
                                  </Button>
                                )}

                                {canResetPassword && isEffectiveActiveSapStatus(effectiveStatus) && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleResetPassword(alloc)}
                                    className="text-[11px] h-7 px-2 text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50"
                                    title="Reset SAP Password & notify student"
                                  >
                                    <KeyRound className="h-3 w-3 mr-0.5" />
                                    <span>Reset</span>
                                  </Button>
                                )}

                                {canRenewPaid && (isEffectiveActiveSapStatus(effectiveStatus) || isExpired) && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void openRenewModal(alloc)}
                                    className="text-[11px] h-7 px-2 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                                    title="Renew SAP Server Access (Requires Verified ₹1,000 Server Fee Payment)"
                                  >
                                    <RefreshCw className="h-3 w-3 mr-1" />
                                    <span>Renew</span>
                                  </Button>
                                )}

                                {canManage && isEffectiveActiveSapStatus(effectiveStatus) && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setRevokeModalAlloc(alloc)}
                                    className="text-[11px] h-7 px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                                  >
                                    Revoke
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={pagedAllocations.page}
              pageSize={pagedAllocations.pageSize}
              totalItems={pagedAllocations.totalItems}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              itemLabel="allocations"
            />
            </>
          )}
        </CardContent>
      </Card>

      {/* Revocation Confirmation Modal */}
      {revokeModalAlloc && (
        <Modal
          isOpen={Boolean(revokeModalAlloc)}
          onClose={() => setRevokeModalAlloc(null)}
          title="Confirm SAP Sandbox Access Revocation"
          description="Are you sure you want to revoke this student's SAP sandbox access? This will terminate active server sessions."
        >
          <div className="space-y-4 text-xs">
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800">
              <p><strong>Student:</strong> {revokeModalAlloc.student_name} ({revokeModalAlloc.admission_number})</p>
              <p className="mt-1"><strong>Server:</strong> {revokeModalAlloc.system_name} ({revokeModalAlloc.sid})</p>
              <p className="mt-1"><strong>SAP User ID:</strong> {revokeModalAlloc.sap_user_id}</p>
            </div>

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button variant="outline" size="sm" onClick={() => setRevokeModalAlloc(null)}>
                Cancel
              </Button>
              <Button variant="destructive" size="sm" onClick={confirmRevoke}>
                Confirm Revocation
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Provision Access Modal */}
      <Modal
        isOpen={isProvisionModalOpen}
        onClose={() => setIsProvisionModalOpen(false)}
        title="Provision Student SAP Sandbox Access"
        description="Allocate credentials, client access, and generate auto-login parameters."
      >
        <form onSubmit={handleProvision} className="space-y-4 text-xs">
          {errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-semibold">
              {errorMessage}
            </div>
          )}

          {systems.length === 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg text-xs space-y-2">
              <div className="flex items-center space-x-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>No SAP Server Endpoints Available</span>
              </div>
              <p>You must configure at least one SAP enterprise server before provisioning student sandbox access.</p>
              {canManage && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setIsProvisionModalOpen(false);
                    openAddServerModal();
                  }}
                  className="text-xs border-amber-300 text-amber-900 hover:bg-amber-100"
                >
                  <Plus className="h-3 w-3 mr-1" />
                  Add SAP Server Endpoint Now
                </Button>
              )}
            </div>
          )}

          {eligibleStudents.length === 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg text-xs">
              <div className="flex items-center space-x-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>No Enrolled Students Available</span>
              </div>
              <p className="mt-1">Please admit and register students before allocating SAP sandbox access.</p>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Select Enrolled Student *
            </label>
            <select
              value={selectedStudentId}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              disabled={eligibleStudents.length === 0}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
            >
              {eligibleStudents.length === 0 ? (
                <option value="">-- No Enrolled Students --</option>
              ) : (
                eligibleStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({s.student_code || s.admission_number} - {s.course_name || 'SAP Program'})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Target SAP Enterprise System *
            </label>
            <select
              value={selectedSystemId}
              onChange={(e) => setSelectedSystemId(e.target.value)}
              disabled={systems.length === 0}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
            >
              {systems.length === 0 ? (
                <option value="">-- No SAP Servers Configured --</option>
              ) : (
                systems.map((sys) => (
                  <option key={sys.id} value={sys.id}>
                    {sys.system_name} ({sys.sid} - Inst: {sys.instance_number} - {sys.active_users ?? 0}/{sys.capacity ?? 50} users)
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Client Number *"
              placeholder="e.g. 800"
              value={customClient}
              onChange={(e) => setCustomClient(e.target.value)}
              required
            />
            <Input
              label="Validity (Months) *"
              type="number"
              min={1}
              max={12}
              value={validMonths}
              onChange={(e) => setValidMonths(Number(e.target.value))}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Custom SAP User ID (Auto if blank)"
              placeholder="e.g. TRAINEE_01"
              value={customUserId}
              onChange={(e) => setCustomUserId(e.target.value)}
            />
            <Input
              label="Custom Password (Auto if blank)"
              placeholder="Default generated"
              value={customPassword}
              onChange={(e) => setCustomPassword(e.target.value)}
            />
          </div>

          <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsProvisionModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="sap"
              size="sm"
              disabled={systems.length === 0 || store.students.length === 0}
            >
              Activate Sandbox Access
            </Button>
          </div>
        </form>
      </Modal>

      {/* Configure SAP Server Endpoint Modal (Add / Edit) */}
      <Modal
        isOpen={isServerModalOpen}
        onClose={() => setIsServerModalOpen(false)}
        title={editingServer ? `Edit SAP Server: ${editingServer.sid}` : 'Add New SAP Server Endpoint'}
        description="Configure enterprise host parameters, SID, instance number, and client configuration."
      >
        <form onSubmit={handleSaveServer} className="space-y-4 text-xs">
          {serverError && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-semibold">
              {serverError}
            </div>
          )}

          <Input
            label="System Display Name *"
            placeholder="e.g. SAP S/4HANA 2023 Enterprise Sandbox"
            value={serverName}
            onChange={(e) => setServerName(e.target.value)}
            required
          />

          <div className="grid grid-cols-3 gap-3">
            <Input
              label="System ID (SID) *"
              placeholder="e.g. S4H"
              maxLength={3}
              value={serverSid}
              onChange={(e) => setServerSid(e.target.value.toUpperCase())}
              required
            />
            <Input
              label="Instance Number *"
              placeholder="e.g. 00"
              maxLength={2}
              value={serverInstance}
              onChange={(e) => setServerInstance(e.target.value)}
              required
            />
            <Input
              label="Default Client *"
              placeholder="e.g. 800"
              maxLength={3}
              value={serverDefaultClient}
              onChange={(e) => setServerDefaultClient(e.target.value)}
              required
            />
          </div>

          <Input
            label="Server Host / IP *"
            placeholder="e.g. s4h-lab.next-generpsolutions.com"
            value={serverHost}
            onChange={(e) => setServerHost(e.target.value)}
            required
          />

          <Input
            label="SAP Router String (Optional)"
            placeholder="e.g. /H/103.212.120.45/S/3299"
            value={serverRouter}
            onChange={(e) => setServerRouter(e.target.value)}
          />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                Operational Status *
              </label>
              <select
                value={serverStatus}
                onChange={(e) => setServerStatus(e.target.value as any)}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="Online">Online (Operational)</option>
                <option value="Maintenance">Maintenance Mode</option>
                <option value="Offline">Offline</option>
              </select>
            </div>
            <Input
              label="Description / Purpose"
              placeholder="e.g. Dedicated for FICO & MM modules"
              value={serverDescription}
              onChange={(e) => setServerDescription(e.target.value)}
            />
          </div>

          <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsServerModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="sap" size="sm">
              {editingServer ? 'Save Changes' : 'Create SAP Server Endpoint'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Allocate & Activate Modal (Pending Complimentary Entitlement) */}
      {activateAlloc && (() => {
        const months = activateAlloc.entitlement_months || (activateAlloc.server_type === 'SAP_ECC' ? 3 : 1);
        const computedExpiry = activateDate ? addCalendarMonthsYmd(activateDate, months) : '—';
        const serverLabel = activateAlloc.server_type
          ? getSapServerTypeLabel(activateAlloc.server_type)
          : activateAlloc.system_name;

        return (
          <Modal
            isOpen={Boolean(activateAlloc)}
            onClose={() => !isActivating && setActivateAlloc(null)}
            title="Allocate & Activate SAP Server Access"
            description="Confirm SAP user creation on the target SAP system before activating the student's complimentary entitlement."
            maxWidth="lg"
          >
            <form onSubmit={handleConfirmAllocateActivate} className="space-y-4 text-xs">
              {activateError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-center space-x-2">
                  <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                  <span>{activateError}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Student</span>
                  <p className="font-bold text-slate-900">{activateAlloc.student_name}</p>
                  <p className="text-[11px] font-mono text-slate-500">{activateAlloc.admission_number}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Target SAP System</span>
                  <p className="font-bold text-slate-900">
                    {activateAlloc.sid} ({activateAlloc.instance_number}) — Client {activateAlloc.client_number}
                  </p>
                  <p className="text-[11px] text-slate-500">{serverLabel}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Allocation Type</span>
                  <p className="font-semibold text-emerald-700">
                    Complimentary – {months} {months === 1 ? 'Month' : 'Months'} Free
                  </p>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Amount Payable</span>
                  <p className="font-bold text-slate-900">₹0</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="SAP User ID *"
                  value={activateUserId}
                  onChange={(e) => setActivateUserId(e.target.value)}
                  placeholder="e.g. SAP_BHARGAVI_DEV_01"
                  required
                />
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    SAP Password *
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type={activateShowPwd ? 'text' : 'password'}
                      value={activatePassword}
                      onChange={(e) => setActivatePassword(e.target.value)}
                      required
                      minLength={6}
                      className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 pr-9 font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]"
                    />
                    <button
                      type="button"
                      onClick={() => setActivateShowPwd((v) => !v)}
                      className="absolute right-2.5 text-slate-400 hover:text-slate-700"
                      title={activateShowPwd ? 'Hide Password' : 'Show Password'}
                    >
                      {activateShowPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Activation Date *
                  </label>
                  <input
                    type="date"
                    value={activateDate}
                    onChange={(e) => setActivateDate(e.target.value)}
                    required
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Calculated Expiry Date
                  </label>
                  <div className="w-full text-xs bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 font-mono font-bold text-emerald-800">
                    {computedExpiry} ({months} {months === 1 ? 'Month' : 'Months'})
                  </div>
                </div>
              </div>

              <Input
                label="Provisioning Reference *"
                placeholder="e.g. SU01-DEV-2026-016"
                value={activateProvRef}
                onChange={(e) => setActivateProvRef(e.target.value)}
                required
              />

              <label className="flex items-start space-x-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activateConfirmed}
                  onChange={(e) => setActivateConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 text-[#0A6ED1] focus:ring-[#0A6ED1]"
                />
                <span className="text-xs text-amber-950 font-medium">
                  I confirm that this SAP user account has been created and verified on the target SAP system, and I authorize activating this complimentary entitlement.
                </span>
              </label>

              <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isActivating}
                  onClick={() => setActivateAlloc(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="sap" size="sm" disabled={isActivating || !activateConfirmed}>
                  {isActivating ? 'Activating...' : 'Confirm Provisioning & Activate'}
                </Button>
              </div>
            </form>
          </Modal>
        );
      })()}

      {/* Paid SAP Server Renewal Modal */}
      {renewAlloc && (() => {
        const plan = renewAlloc.server_type ? SAP_SERVER_PRICING[renewAlloc.server_type as SapServerTypeCode] : undefined;
        const renewalMonths = plan?.unitMonths ?? (renewAlloc.server_type === 'SAP_ECC' ? 3 : 1);
        const renewalAmount = plan?.pricePerUnit ?? 1000;
        const effectiveSt = getEffectiveSapAllocationStatus(renewAlloc, { referenceDate: now });
        const startBasis =
          isEffectiveActiveSapStatus(effectiveSt) && renewAlloc.valid_to
            ? renewAlloc.valid_to
            : getTodayInInstituteTimezone();
        const projectedExpiry = addCalendarMonthsYmd(startBasis, renewalMonths);

        return (
          <Modal
            isOpen={Boolean(renewAlloc)}
            onClose={() => !isRenewing && setRenewAlloc(null)}
            title="Renew SAP Server Access (Paid Renewal)"
            description="Paid SAP server renewals require a verified Server Fee payment before extending validity."
            maxWidth="lg"
          >
            <form onSubmit={handleConfirmRenew} className="space-y-4 text-xs">
              {renewError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 flex items-center space-x-2">
                  <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                  <span>{renewError}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Student</span>
                  <p className="font-bold text-slate-900">{renewAlloc.student_name}</p>
                  <p className="text-[11px] font-mono text-slate-500">{renewAlloc.admission_number}</p>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Renewal Plan</span>
                  <p className="font-bold text-slate-900">
                    ₹{renewalAmount.toLocaleString('en-IN')} for {renewalMonths} {renewalMonths === 1 ? 'Month' : 'Months'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {renewAlloc.sid} ({effectiveSt})
                  </p>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Validity Basis</span>
                  <p className="font-medium text-slate-800">
                    {isEffectiveActiveSapStatus(effectiveSt)
                      ? `Extends from current expiry (${startBasis})`
                      : `Starts from reactivation (${startBasis})`}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">New Expiry Date</span>
                  <p className="font-mono font-bold text-emerald-700">{projectedExpiry}</p>
                </div>
              </div>

              {renewLoadingPayments ? (
                <p className="text-slate-500 py-2">Checking verified Server Fee payments...</p>
              ) : renewVerifiedPayments.length === 0 ? (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                  <p className="font-semibold text-amber-900">
                    No unapplied verified Server Fee payment found for this student.
                  </p>
                  <p className="text-amber-800">
                    Record and verify a ₹{renewalAmount.toLocaleString('en-IN')} Server Fee payment first — paid renewals never reduce course outstanding.
                  </p>
                  <Link
                    href={`/accounts/payments?studentId=${encodeURIComponent(renewAlloc.student_id)}&category=SERVER_FEE${renewAlloc.server_type ? `&serverType=${encodeURIComponent(renewAlloc.server_type)}` : ''}`}
                    className="inline-flex items-center px-3 py-1.5 rounded-md bg-[#0A6ED1] text-white font-semibold text-xs hover:bg-blue-700"
                  >
                    Record Server Fee Payment &rarr;
                  </Link>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                      Verified Server Fee Payment *
                    </label>
                    <select
                      value={renewSelectedPaymentId}
                      onChange={(e) => setRenewSelectedPaymentId(e.target.value)}
                      className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
                    >
                      {renewVerifiedPayments.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.receipt_number || p.id} — Verified — Awaiting SAP Renewal • ₹{p.amount_paid} ({p.server_validity_months || renewalMonths}m) • {p.payment_date}
                        </option>
                      ))}
                    </select>
                  </div>

                  <Input
                    label="Provisioning / Renewal Reference"
                    placeholder="e.g. SU01-REN-2026-001"
                    value={renewProvRef}
                    onChange={(e) => setRenewProvRef(e.target.value)}
                  />
                </>
              )}

              <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isRenewing}
                  onClick={() => setRenewAlloc(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="sap"
                  size="sm"
                  disabled={isRenewing || renewVerifiedPayments.length === 0 || !renewSelectedPaymentId}
                >
                  {isRenewing ? 'Applying Renewal...' : 'Apply Paid Renewal'}
                </Button>
              </div>
            </form>
          </Modal>
        );
      })()}

      {/* Manual SU01 SAP Password Reset Confirmation Modal */}
      {resetModalAlloc && (
        <Modal
          isOpen={Boolean(resetModalAlloc)}
          onClose={() => !isResetting && setResetModalAlloc(null)}
          title="Confirm SAP Password Reset (SU01)"
          description="Complete the password change in SAP GUI / SU01 first, then record the confirmed credential and reference."
        >
          <form onSubmit={handleConfirmResetPassword} className="space-y-4 text-xs">
            {resetError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 flex items-start space-x-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{resetError}</span>
              </div>
            )}

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
              <p><strong>Student:</strong> {resetModalAlloc.student_name} ({resetModalAlloc.admission_number})</p>
              <p><strong>SAP System:</strong> {resetModalAlloc.system_name} ({resetModalAlloc.sid} / Client {resetModalAlloc.client_number})</p>
              <p><strong>SAP User ID:</strong> <span className="font-mono font-bold">{resetModalAlloc.sap_user_id}</span></p>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700">
                Updated SAP Password (set in SU01) *
              </label>
              <div className="flex items-center gap-2">
                <input
                  type={resetShowPwd ? 'text' : 'password'}
                  value={resetPasswordInput}
                  onChange={(e) => setResetPasswordInput(e.target.value)}
                  placeholder="Enter updated SAP password"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#0A6ED1]"
                  required
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setResetShowPwd((v) => !v)}
                  className="text-[11px] shrink-0"
                >
                  {resetShowPwd ? 'Hide' : 'Show'}
                </Button>
              </div>
            </div>

            <Input
              label="SAP SU01 Confirmation Reference *"
              placeholder="e.g. SU01-PWD-2026-001"
              value={resetProvRef}
              onChange={(e) => setResetProvRef(e.target.value)}
              required
            />

            <label className="flex items-start space-x-2 p-3 bg-amber-50 border border-amber-200 rounded-xl cursor-pointer">
              <input
                type="checkbox"
                checked={resetConfirmed}
                onChange={(e) => setResetConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#0A6ED1] focus:ring-[#0A6ED1]"
              />
              <span className="text-[11px] text-amber-900 font-medium">
                I confirm the actual SAP account password has been changed in SAP GUI / SU01 and matches the password entered above.
              </span>
            </label>

            <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isResetting}
                onClick={() => setResetModalAlloc(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="sap"
                size="sm"
                disabled={isResetting || !resetConfirmed}
              >
                {isResetting ? 'Recording Reset...' : 'Confirm Password Reset'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
