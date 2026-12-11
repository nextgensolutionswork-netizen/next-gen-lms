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
import { StudentSearchSelect } from '@/components/ui/student-search-select';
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
  calculateServerFeeAmount,
  getSapServerTypeLabel,
  getServerValidityLabel,
  SAP_SERVER_PRICING,
  type SapServerTypeCode,
} from '@/lib/utils/payment-categories';
import { getTodayInInstituteTimezone } from '@/lib/utils/schedule-date';
import {
  detectSapModuleFromSystemName,
  getActiveSystemsByServerType,
  inferSapServerType,
  type SapModuleCode,
} from '@/lib/utils/sap-server-catalog';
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
  const [serverTypeFilter, setServerTypeFilter] = React.useState<'All' | 'SAP_ECC' | 'SAP_S4HANA'>('All');
  const [expiryWindowFilter, setExpiryWindowFilter] = React.useState<'all' | 'today' | '3d' | '7d' | '30d'>('all');
  const [instituteFilter, setInstituteFilter] = React.useState<string>('All');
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
  const [activateServerType, setActivateServerType] = React.useState<SapServerTypeCode>('SAP_ECC');
  const [activateSystemId, setActivateSystemId] = React.useState('');
  const [activateClient, setActivateClient] = React.useState('100');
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

  const isStudent = role === 'student';
  const canManage = hasPermission('batches:write') || role === 'admin' || role === 'super_admin';
  const canAllocateAndActivate = canManage || role === 'support' || role === 'onboarding_team';
  const canResetPassword = canManage || role === 'support';
  const canRenewPaid = canManage || role === 'support' || role === 'accountant';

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
  const [selectedServerType, setSelectedServerType] = React.useState<SapServerTypeCode>('SAP_S4HANA');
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
  const [serverType, setServerType] = React.useState<SapServerTypeCode>('SAP_S4HANA');
  const [serverModule, setServerModule] = React.useState<SapModuleCode | ''>('');
  const [serverSid, setServerSid] = React.useState('');
  const [serverInstance, setServerInstance] = React.useState('00');
  const [serverHost, setServerHost] = React.useState('');
  const [serverRouter, setServerRouter] = React.useState('');
  const [serverDefaultClient, setServerDefaultClient] = React.useState('800');
  const [serverDescription, setServerDescription] = React.useState('');
  const [serverStatus, setServerStatus] = React.useState<'Online' | 'Maintenance' | 'Offline'>('Online');
  const [serverIsActive, setServerIsActive] = React.useState(true);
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
      setSelectedSystemId((prev) => {
        if (prev && sysResult.some((s) => s.id === prev && s.is_active !== false)) return prev;
        return getActiveSystemsByServerType(sysResult, 'SAP_S4HANA')[0]?.id || sysResult[0]?.id || '';
      });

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

  const handleResetPassword = async (alloc: SapServerAllocation) => {
    if (!canResetPassword) return;
    if (!window.confirm(`Generate new random SAP sandbox password for ${alloc.student_name} (${alloc.sap_user_id})?`)) {
      return;
    }
    try {
      const res = await resetSapPassword(alloc.id, undefined, currentActorId);
      setStatusMessage({
        type: 'success',
        text: `New SAP password set for ${alloc.student_name}: "${res.generatedPassword}". Student access active.`,
      });
      refreshData();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Failed to reset password' });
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
    const initialType: SapServerTypeCode =
      (alloc.server_type as SapServerTypeCode) ||
      inferSapServerType({ id: alloc.system_id, system_name: alloc.system_name, sid: alloc.sid }) ||
      'SAP_ECC';
    const matchingActive = getActiveSystemsByServerType(systems, initialType);
    const matchedSys =
      matchingActive.find((s) => s.id === alloc.system_id) || matchingActive[0] || systems.find((s) => s.id === alloc.system_id);

    setActivateAlloc(alloc);
    setActivateServerType(initialType);
    setActivateSystemId(matchedSys?.id || '');
    setActivateClient(alloc.client_number || matchedSys?.default_client || (initialType === 'SAP_ECC' ? '100' : '800'));
    setActivateUserId(
      alloc.sap_user_id && alloc.sap_user_id !== 'PENDING'
        ? alloc.sap_user_id
        : generateUniqueSapUserId(alloc.student_name, matchedSys?.sid || alloc.sid, allocations)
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
          system_id: activateSystemId || undefined,
          client_number: activateClient.trim() || undefined,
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
      const res = await fetch(`/api/fees/payments?student_id=${encodeURIComponent(alloc.student_id)}`, {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const json = await res.json().catch(() => ({}));
      const list: any[] = Array.isArray(json.payments) ? json.payments : [];
      const appliedIds = new Set(alloc.applied_payment_ids || []);
      const eligible = list.filter((p) => {
        const st = String(p.approval_status || p.status || '').toLowerCase();
        const isVerified = st.includes('approved') || st.includes('verified') || st === 'success';
        const cat = String(p.payment_category || p.fee_category || '').toUpperCase();
        const isServerFee = cat === 'SERVER_FEE' || cat.includes('SERVER');
        const matchesType = !alloc.server_type || !p.server_type || p.server_type === alloc.server_type;
        return isVerified && isServerFee && matchesType && !appliedIds.has(p.id);
      });
      setRenewVerifiedPayments(eligible);
      if (eligible.length > 0) {
        setRenewSelectedPaymentId(eligible[0].id);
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
      setRenewError('A verified Server Fee payment is required before renewing SAP access.');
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
    setServerType('SAP_S4HANA');
    setServerModule('');
    setServerSid('');
    setServerInstance('00');
    setServerHost('');
    setServerRouter('');
    setServerDefaultClient('800');
    setServerDescription('');
    setServerStatus('Online');
    setServerIsActive(true);
    setServerError(null);
    setIsServerModalOpen(true);
  };

  const openEditServerModal = (sys: SapServerSystem) => {
    const inferredType = inferSapServerType(sys) || 'SAP_S4HANA';
    setEditingServer(sys);
    setServerName(sys.system_name);
    setServerType(inferredType);
    setServerModule(sys.sap_module || detectSapModuleFromSystemName(sys.system_name) || '');
    setServerSid(sys.sid);
    setServerInstance(sys.instance_number);
    setServerHost(sys.server_host || (sys as any).ip_or_host || '');
    setServerRouter(sys.sap_router || '');
    setServerDefaultClient(sys.default_client);
    setServerDescription(sys.description);
    setServerStatus(sys.status);
    setServerIsActive(sys.is_active !== false);
    setServerError(null);
    setIsServerModalOpen(true);
  };

  const handleSaveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setServerError(null);

    if (!serverName.trim() || !serverSid.trim() || !serverHost.trim()) {
      setServerError('Please provide System Name, SID, and Server Host.');
      return;
    }

    const resolvedModule = serverModule || detectSapModuleFromSystemName(serverName.trim());

    try {
      if (editingServer) {
        await updateSapServerSystem(
          editingServer.id,
          {
            system_name: serverName.trim(),
            server_type: serverType,
            sap_module: resolvedModule,
            sid: serverSid.toUpperCase().trim(),
            instance_number: serverInstance.trim() || '00',
            server_host: serverHost.trim(),
            sap_router: serverRouter.trim() || undefined,
            default_client: serverDefaultClient.trim() || (serverType === 'SAP_ECC' ? '100' : '800'),
            description: serverDescription.trim(),
            status: serverStatus,
            is_active: serverIsActive,
          } as any,
          currentActorId
        );
        setStatusMessage({ type: 'success', text: `SAP System ${serverName.trim()} (${serverSid.toUpperCase()}) updated successfully.` });
      } else {
        await createSapServerSystem(
          {
            system_name: serverName.trim(),
            server_type: serverType,
            sap_module: resolvedModule,
            sid: serverSid.toUpperCase().trim(),
            instance_number: serverInstance.trim() || '00',
            server_host: serverHost.trim(),
            sap_router: serverRouter.trim() || undefined,
            default_client: serverDefaultClient.trim() || (serverType === 'SAP_ECC' ? '100' : '800'),
            description: serverDescription.trim(),
            status: serverStatus,
            is_active: serverIsActive,
          } as any,
          currentActorId
        );
        setStatusMessage({ type: 'success', text: `New SAP System ${serverName.trim()} (${serverSid.toUpperCase()}) configured and available.` });
      }
      setIsServerModalOpen(false);
      void refreshData();
    } catch (err: any) {
      setServerError(err.message || 'Failed to save SAP Server System');
    }
  };

  const handleToggleServerActive = async (sys: SapServerSystem) => {
    if (!canManage) return;
    const nextActive = sys.is_active === false;
    try {
      const res = await fetch('/api/academics/sap-systems', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'toggle_active',
          systemId: sys.id,
          is_active: nextActive,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || `Failed to ${nextActive ? 'activate' : 'deactivate'} SAP server.`);
      }
      const deps = typeof json.active_dependencies === 'number' ? json.active_dependencies : 0;
      setStatusMessage({
        type: 'success',
        text: nextActive
          ? `SAP System "${sys.system_name}" activated for new allocations.`
          : `SAP System "${sys.system_name}" deactivated for new allocations (${deps} active/pending allocation(s) preserved).`,
      });
      void refreshData();
    } catch (err: any) {
      setStatusMessage({ type: 'error', text: err?.message || 'Failed to update SAP system status.' });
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

  const sapDashboardMetrics = React.useMemo(() => {
    const todayStr = getTodayInInstituteTimezone(now);
    const monthPrefix = todayStr.slice(0, 7);
    const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
    const uniqueStudents = new Set(scopedAllocations.map((a) => a.student_id));

    let totalRenewals = 0;
    let renewalsThisMonth = 0;
    let expiringToday = 0;
    let expiring3d = 0;
    let expiring7d = 0;
    let upcomingRenewals = 0;

    const ecc = { total: 0, active: 0, pending: 0, expired: 0 };
    const s4 = { total: 0, active: 0, pending: 0, expired: 0 };

    let missingUsernames = 0;
    let missingValidityDates = 0;
    const seenStudentServerType = new Set<string>();
    let duplicateAllocations = 0;

    for (const a of scopedAllocations) {
      const eff = getEffectiveSapAllocationStatus(a, { referenceDate: now });
      const stype = a.server_type === 'SAP_S4HANA' ? 'SAP_S4HANA' : 'SAP_ECC';
      const bucket = stype === 'SAP_S4HANA' ? s4 : ecc;
      bucket.total += 1;
      if (eff === 'Pending Allocation') bucket.pending += 1;
      else if (eff === 'Expired') bucket.expired += 1;
      else if (isEffectiveActiveSapStatus(eff)) bucket.active += 1;

      const hist = Array.isArray((a as any).renewal_history) ? ((a as any).renewal_history as any[]) : [];
      const renewalCount = hist.length > 0 ? hist.length : Math.max(0, ((a.applied_payment_ids || []).length) - (a.is_complimentary ? 0 : 1));
      totalRenewals += renewalCount;
      renewalsThisMonth += hist.filter((h) => String(h.renewal_date || h.renewed_at || '').startsWith(monthPrefix)).length;

      if (isEffectiveActiveSapStatus(eff) && a.valid_to) {
        const expMs = Date.parse(`${String(a.valid_to).slice(0, 10)}T00:00:00Z`);
        if (!Number.isNaN(expMs)) {
          const days = Math.round((expMs - todayMs) / 86400000);
          if (days === 0) expiringToday += 1;
          if (days >= 0 && days <= 3) expiring3d += 1;
          if (days >= 0 && days <= 7) expiring7d += 1;
          if (days >= 0 && days <= 30) upcomingRenewals += 1;
        }
      }

      if (a.status !== 'Pending Allocation' && (!a.sap_user_id || a.sap_user_id === 'PENDING')) missingUsernames += 1;
      if (a.status !== 'Pending Allocation' && (!a.valid_from || !a.valid_to)) missingValidityDates += 1;
      const dedupeKey = `${a.student_id}::${stype}`;
      if (seenStudentServerType.has(dedupeKey)) duplicateAllocations += 1;
      else seenStudentServerType.add(dedupeKey);
    }

    const studentsWithoutAllocations = eligibleStudents.filter((s) => !uniqueStudents.has(s.id)).length;
    const institutes = Array.from(
      new Set(scopedAllocations.map((a) => a.institute_name).filter((v): v is string => Boolean(v)))
    );

    return {
      uniqueStudentsCount: uniqueStudents.size,
      totalRenewals,
      renewalsThisMonth,
      expiringToday,
      expiring3d,
      expiring7d,
      upcomingRenewals,
      ecc,
      s4,
      institutes,
      reconciliation: {
        studentsWithoutAllocations,
        pendingAllocations: statusCounts.pendingAllocation,
        missingUsernames,
        missingValidityDates,
        expiredAllocations: statusCounts.expired,
        duplicateAllocations,
      },
    };
  }, [scopedAllocations, eligibleStudents, statusCounts, now]);

  const filteredAllocations = React.useMemo(() => {
    const todayStr = getTodayInInstituteTimezone(now);
    const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
    return scopedAllocations.filter((alloc) => {
      if (!isAllocationMatchingFilter(alloc, statusFilter, { referenceDate: now })) return false;
      if (serverTypeFilter !== 'All') {
        const stype = alloc.server_type === 'SAP_S4HANA' ? 'SAP_S4HANA' : 'SAP_ECC';
        if (stype !== serverTypeFilter) return false;
      }
      if (instituteFilter !== 'All' && alloc.institute_name !== instituteFilter) return false;
      if (expiryWindowFilter !== 'all') {
        const eff = getEffectiveSapAllocationStatus(alloc, { referenceDate: now });
        if (!isEffectiveActiveSapStatus(eff) || !alloc.valid_to) return false;
        const expMs = Date.parse(`${String(alloc.valid_to).slice(0, 10)}T00:00:00Z`);
        if (Number.isNaN(expMs)) return false;
        const days = Math.round((expMs - todayMs) / 86400000);
        if (expiryWindowFilter === 'today' && days !== 0) return false;
        if (expiryWindowFilter === '3d' && (days < 0 || days > 3)) return false;
        if (expiryWindowFilter === '7d' && (days < 0 || days > 7)) return false;
        if (expiryWindowFilter === '30d' && (days < 0 || days > 30)) return false;
      }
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
  }, [scopedAllocations, statusFilter, serverTypeFilter, expiryWindowFilter, instituteFilter, search, now]);

  const exportSapAllocations = (format: 'csv' | 'excel') => {
    const headers = [
      'Student Name',
      'Admission #',
      'Institute',
      'Course',
      'Server Type',
      'SAP System',
      'Client',
      'SAP Username',
      'Package',
      'Activation Date',
      'Expiry Date',
      'Status',
    ];
    const rows = filteredAllocations.map((a) => [
      a.student_name,
      a.admission_number,
      a.institute_name || 'Main',
      a.course_name || '',
      a.server_type || 'SAP_ECC',
      `${a.system_name} (${a.sid})`,
      a.client_number || '',
      a.status === 'Pending Allocation' ? 'PENDING' : a.sap_user_id,
      a.is_complimentary ? `Complimentary (${a.entitlement_months || 0}m)` : `Paid (${a.entitlement_months || 0}m)`,
      a.valid_from || '',
      a.valid_to || '',
      getEffectiveSapAllocationStatus(a, { referenceDate: now }),
    ]);
    if (format === 'csv') {
      const csv = [headers, ...rows]
        .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
        .join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `sap-server-allocations-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      return;
    }
    const esc = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const headerXml = `<Row>${headers.map((h) => `<Cell><Data ss:Type="String">${esc(h)}</Data></Cell>`).join('')}</Row>`;
    const rowsXml = rows
      .map((r) => `<Row>${r.map((c) => `<Cell><Data ss:Type="String">${esc(c)}</Data></Cell>`).join('')}</Row>`)
      .join('');
    const xml = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="SAP Allocations"><Table>${headerXml}${rowsXml}</Table></Worksheet></Workbook>`;
    const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `sap-server-allocations-${new Date().toISOString().slice(0, 10)}.xls`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const { page, pageSize, setPage, setPageSize, resetPage } = usePagination();
  const isFirstSapFilterRun = React.useRef(true);
  React.useEffect(() => {
    if (isFirstSapFilterRun.current) {
      isFirstSapFilterRun.current = false;
      return;
    }
    resetPage();
  }, [statusFilter, serverTypeFilter, expiryWindowFilter, instituteFilter, search, resetPage]);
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
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 bg-blue-100 px-2 py-0.5 rounded">
                          {getSapServerTypeLabel(inferSapServerType(sys)) || 'SAP'}
                        </span>
                        {(sys.sap_module || detectSapModuleFromSystemName(sys.system_name)) && (
                          <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded">
                            {sys.sap_module || detectSapModuleFromSystemName(sys.system_name)}
                          </span>
                        )}
                        <span className="text-[10px] font-mono text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                          SID: {sys.sid} ({sys.instance_number}) · Clt {sys.default_client}
                        </span>
                      </div>
                      <h3 className="font-bold text-slate-900 text-sm mt-1.5">{sys.system_name}</h3>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                        {sys.server_host || (sys as any).ip_or_host}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge
                        variant={
                          sys.is_active === false
                            ? 'outline'
                            : sys.status === 'Online'
                            ? 'success'
                            : sys.status === 'Maintenance'
                            ? 'warning'
                            : 'destructive'
                        }
                      >
                        {sys.is_active === false ? 'Inactive' : sys.status}
                      </Badge>
                    </div>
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
                          onClick={() => void handleToggleServerActive(sys)}
                          className={`text-[11px] h-6 px-2 ${
                            sys.is_active === false
                              ? 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                              : 'text-amber-700 border-amber-200 hover:bg-amber-50'
                          }`}
                          title={
                            sys.is_active === false
                              ? 'Activate for new allocations'
                              : 'Deactivate for new allocations (preserves existing allocations)'
                          }
                        >
                          <span>{sys.is_active === false ? 'Activate' : 'Deactivate'}</span>
                        </Button>
                        {sys.is_active !== false && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleDeleteServer(sys)}
                            className="text-[11px] h-6 px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                            title="Delete SAP Server Endpoint (only if no allocations exist)"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        )}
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

      {/* SAP Server Management Dashboard KPIs, ECC/S4HANA Summary, Expiry Monitoring & Reconciliation */}
      {!isStudent && !isLoading && !loadError && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              {
                label: 'Total Allocations',
                val: statusCounts.all,
                sub: `${sapDashboardMetrics.uniqueStudentsCount} unique students`,
                accent: 'text-slate-900',
                onClick: () => {
                  setStatusFilter('All');
                  setExpiryWindowFilter('all');
                  setServerTypeFilter('All');
                },
              },
              {
                label: 'Active Servers',
                val: statusCounts.active,
                sub: 'Live access',
                accent: 'text-emerald-700',
                onClick: () => {
                  setStatusFilter('Active');
                  setExpiryWindowFilter('all');
                },
              },
              {
                label: 'Pending Activation',
                val: statusCounts.pendingAllocation,
                sub: 'Awaiting provisioning',
                accent: 'text-amber-700',
                onClick: () => {
                  setStatusFilter('Pending Allocation');
                  setExpiryWindowFilter('all');
                },
              },
              {
                label: 'Total Server Renewals',
                val: sapDashboardMetrics.totalRenewals,
                sub: 'Historical renewals',
                accent: 'text-[#0A6ED1]',
                onClick: () => {
                  setStatusFilter('All');
                  setExpiryWindowFilter('all');
                },
              },
              {
                label: 'Renewals This Month',
                val: sapDashboardMetrics.renewalsThisMonth,
                sub: 'Current month',
                accent: 'text-indigo-700',
                onClick: () => {
                  setStatusFilter('Active');
                  setExpiryWindowFilter('all');
                },
              },
              {
                label: 'Upcoming Renewals',
                val: sapDashboardMetrics.upcomingRenewals,
                sub: 'Expiring within 30d',
                accent: 'text-orange-700',
                onClick: () => {
                  setStatusFilter('Active');
                  setExpiryWindowFilter('30d');
                },
              },
              {
                label: 'Expired Servers',
                val: statusCounts.expired,
                sub: 'Renewal required',
                accent: 'text-rose-700',
                onClick: () => {
                  setStatusFilter('Expired');
                  setExpiryWindowFilter('all');
                },
              },
            ].map((card) => (
              <button key={card.label} type="button" onClick={card.onClick} className="text-left group">
                <Card className="hover:border-[#0A6ED1] transition-colors cursor-pointer h-full">
                  <CardContent className="p-3">
                    <p className="text-[11px] font-semibold text-slate-500 group-hover:text-[#0A6ED1]">{card.label}</p>
                    <p className={`text-xl font-bold mt-1 ${card.accent}`}>{card.val}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">{card.sub}</p>
                  </CardContent>
                </Card>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
            <Card>
              <CardContent className="p-3.5 space-y-2">
                <p className="font-bold text-slate-700 uppercase text-[10px] tracking-wider">ECC &amp; S/4HANA Status Summary</p>
                <div className="flex items-center justify-between py-1 border-b border-slate-100">
                  <button type="button" onClick={() => setServerTypeFilter('SAP_ECC')} className="font-semibold text-slate-800 hover:text-[#0A6ED1]">
                    SAP ECC ({sapDashboardMetrics.ecc.total})
                  </button>
                  <span className="text-slate-600">
                    Active {sapDashboardMetrics.ecc.active} · Pending {sapDashboardMetrics.ecc.pending} · Expired {sapDashboardMetrics.ecc.expired}
                  </span>
                </div>
                <div className="flex items-center justify-between py-1">
                  <button type="button" onClick={() => setServerTypeFilter('SAP_S4HANA')} className="font-semibold text-slate-800 hover:text-[#0A6ED1]">
                    SAP S/4HANA ({sapDashboardMetrics.s4.total})
                  </button>
                  <span className="text-slate-600">
                    Active {sapDashboardMetrics.s4.active} · Pending {sapDashboardMetrics.s4.pending} · Expired {sapDashboardMetrics.s4.expired}
                  </span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-3.5 space-y-2">
                <p className="font-bold text-slate-700 uppercase text-[10px] tracking-wider">Expiry Monitoring Window</p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { key: 'today' as const, label: 'Expiring Today', val: sapDashboardMetrics.expiringToday },
                    { key: '3d' as const, label: 'Within 3 Days', val: sapDashboardMetrics.expiring3d },
                    { key: '7d' as const, label: 'Within 7 Days', val: sapDashboardMetrics.expiring7d },
                  ].map((w) => (
                    <button
                      key={w.key}
                      type="button"
                      onClick={() => {
                        setStatusFilter('Active');
                        setExpiryWindowFilter(w.key);
                      }}
                      className={`p-2 rounded border text-left transition-colors ${
                        expiryWindowFilter === w.key
                          ? 'border-[#0A6ED1] bg-blue-50'
                          : 'border-slate-200 hover:border-[#0A6ED1]'
                      }`}
                    >
                      <div className="text-[10px] text-slate-500">{w.label}</div>
                      <div className="text-base font-bold text-slate-900">{w.val}</div>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-3.5 space-y-1.5">
                <p className="font-bold text-slate-700 uppercase text-[10px] tracking-wider">Historical Data Reconciliation (Read-Only)</p>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-600">
                  <div>Without Allocation: <strong>{sapDashboardMetrics.reconciliation.studentsWithoutAllocations}</strong></div>
                  <div>Pending Allocation: <strong>{sapDashboardMetrics.reconciliation.pendingAllocations}</strong></div>
                  <div>Missing Username: <strong>{sapDashboardMetrics.reconciliation.missingUsernames}</strong></div>
                  <div>Missing Validity: <strong>{sapDashboardMetrics.reconciliation.missingValidityDates}</strong></div>
                  <div>Expired: <strong>{sapDashboardMetrics.reconciliation.expiredAllocations}</strong></div>
                  <div>Duplicate Type: <strong>{sapDashboardMetrics.reconciliation.duplicateAllocations}</strong></div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Filters and Search Bar */}
      <Card className="p-4">
        <div className="flex flex-col gap-3">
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

            {!isStudent && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  aria-label="Filter by server type"
                  value={serverTypeFilter}
                  onChange={(e) => setServerTypeFilter(e.target.value as any)}
                  className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                >
                  <option value="All">All Server Types</option>
                  <option value="SAP_ECC">SAP ECC</option>
                  <option value="SAP_S4HANA">SAP S/4HANA</option>
                </select>
                <select
                  aria-label="Filter by institute"
                  value={instituteFilter}
                  onChange={(e) => setInstituteFilter(e.target.value)}
                  className="h-8 border border-slate-300 rounded-md px-2 bg-white"
                >
                  <option value="All">All Institutes</option>
                  {sapDashboardMetrics.institutes.map((inst) => (
                    <option key={inst} value={inst}>{inst}</option>
                  ))}
                </select>
                <Button type="button" variant="outline" size="sm" onClick={() => exportSapAllocations('csv')} className="h-8 text-xs">
                  <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
                </Button>
                <Button type="button" variant="sap" size="sm" onClick={() => exportSapAllocations('excel')} className="h-8 text-xs">
                  <Download className="h-3.5 w-3.5 mr-1" /> Export Excel
                </Button>
              </div>
            )}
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
                                    title="Renew SAP Server Access (Requires Verified Server Fee Payment)"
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

          <StudentSearchSelect
            label="Select Enrolled Student *"
            students={eligibleStudents}
            selectedId={selectedStudentId}
            onChange={(id) => setSelectedStudentId(id)}
            placeholder={eligibleStudents.length === 0 ? '-- No Enrolled Students --' : '-- Select Enrolled Student --'}
            disabled={eligibleStudents.length === 0}
            required
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                SAP Server Type *
              </label>
              <select
                value={selectedServerType}
                onChange={(e) => {
                  const nextType = e.target.value as SapServerTypeCode;
                  setSelectedServerType(nextType);
                  const nextSystems = getActiveSystemsByServerType(systems, nextType);
                  if (nextSystems.length > 0) {
                    setSelectedSystemId(nextSystems[0].id);
                    setCustomClient(nextSystems[0].default_client || (nextType === 'SAP_ECC' ? '100' : '800'));
                  } else {
                    setSelectedSystemId('');
                  }
                }}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="SAP_S4HANA">SAP S/4HANA</option>
                <option value="SAP_ECC">SAP ECC</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                SAP System *
              </label>
              {(() => {
                const filteredSystems = getActiveSystemsByServerType(systems, selectedServerType);
                const activeSys = filteredSystems.find((s) => s.id === selectedSystemId) || filteredSystems[0];
                const detectedMod = activeSys?.sap_module || detectSapModuleFromSystemName(activeSys?.system_name);
                return (
                  <>
                    <select
                      value={selectedSystemId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setSelectedSystemId(nextId);
                        const chosen = filteredSystems.find((s) => s.id === nextId);
                        if (chosen?.default_client) {
                          setCustomClient(chosen.default_client);
                        }
                      }}
                      disabled={filteredSystems.length === 0}
                      className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
                    >
                      {filteredSystems.length === 0 ? (
                        <option value="">-- No Active Systems for {getSapServerTypeLabel(selectedServerType)} --</option>
                      ) : (
                        filteredSystems.map((sys) => (
                          <option key={sys.id} value={sys.id}>
                            {sys.system_name} ({sys.sid} · Clt {sys.default_client})
                          </option>
                        ))
                      )}
                    </select>
                    {detectedMod && (
                      <p className="text-[11px] text-indigo-700 font-semibold mt-1">
                        Auto-identified Module: {detectedMod}
                      </p>
                    )}
                  </>
                );
              })()}
            </div>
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                SAP Server Type *
              </label>
              <select
                value={serverType}
                onChange={(e) => {
                  const nextType = e.target.value as SapServerTypeCode;
                  setServerType(nextType);
                  if (!editingServer) {
                    setServerDefaultClient(nextType === 'SAP_ECC' ? '100' : '800');
                  }
                }}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="SAP_S4HANA">SAP S/4HANA</option>
                <option value="SAP_ECC">SAP ECC</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                SAP Module (Auto-detected)
              </label>
              <select
                value={serverModule || detectSapModuleFromSystemName(serverName) || ''}
                onChange={(e) => setServerModule((e.target.value as SapModuleCode) || '')}
                className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
              >
                <option value="">Auto-detect from System Name</option>
                <option value="FICO">FICO</option>
                <option value="MM">MM</option>
                <option value="ABAP">ABAP</option>
              </select>
            </div>
          </div>

          <Input
            label="System Display Name *"
            placeholder="e.g. 41 FICO, 08 MM, 48 ABAP"
            value={serverName}
            onChange={(e) => {
              const val = e.target.value;
              setServerName(val);
              const detected = detectSapModuleFromSystemName(val);
              if (detected) setServerModule(detected);
            }}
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

          <label className="flex items-center space-x-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={serverIsActive}
              onChange={(e) => setServerIsActive(e.target.checked)}
              className="rounded border-slate-300 text-[#0A6ED1] focus:ring-[#0A6ED1]"
            />
            <span>Active for new student allocations (uncheck to deactivate without deleting existing allocations)</span>
          </label>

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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Server Type *
                  </label>
                  <select
                    value={activateServerType}
                    onChange={(e) => {
                      const nextType = e.target.value as SapServerTypeCode;
                      setActivateServerType(nextType);
                      const nextSystems = getActiveSystemsByServerType(systems, nextType);
                      const first = nextSystems[0];
                      setActivateSystemId(first?.id || '');
                      setActivateClient(first?.default_client || (nextType === 'SAP_ECC' ? '100' : '800'));
                    }}
                    disabled={Boolean(activateAlloc.server_type)}
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 disabled:bg-slate-100"
                  >
                    <option value="SAP_S4HANA">SAP S/4HANA</option>
                    <option value="SAP_ECC">SAP ECC</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    SAP System *
                  </label>
                  {(() => {
                    const available = getActiveSystemsByServerType(systems, activateServerType);
                    const chosen = available.find((s) => s.id === activateSystemId);
                    const detectedMod = chosen?.sap_module || detectSapModuleFromSystemName(chosen?.system_name);
                    return (
                      <>
                        <select
                          value={activateSystemId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setActivateSystemId(nextId);
                            const sys = available.find((s) => s.id === nextId);
                            if (sys?.default_client) setActivateClient(sys.default_client);
                          }}
                          className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
                        >
                          {available.length === 0 ? (
                            <option value="">-- No Active Systems --</option>
                          ) : (
                            available.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.system_name} ({s.sid})
                              </option>
                            ))
                          )}
                        </select>
                        {detectedMod && (
                          <p className="text-[10px] text-indigo-700 font-semibold mt-1">
                            Module: {detectedMod}
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
                <Input
                  label="SAP Client *"
                  value={activateClient}
                  onChange={(e) => setActivateClient(e.target.value)}
                  placeholder="e.g. 100 or 800"
                  maxLength={10}
                  required
                />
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    Server Type *
                  </label>
                  <select
                    value={activateServerType}
                    onChange={(e) => {
                      const nextType = e.target.value as SapServerTypeCode;
                      setActivateServerType(nextType);
                      const nextSystems = getActiveSystemsByServerType(systems, nextType);
                      const first = nextSystems[0];
                      setActivateSystemId(first?.id || '');
                      setActivateClient(first?.default_client || (nextType === 'SAP_ECC' ? '100' : '800'));
                    }}
                    disabled={Boolean(activateAlloc.server_type)}
                    className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 disabled:bg-slate-100"
                  >
                    <option value="SAP_S4HANA">SAP S/4HANA</option>
                    <option value="SAP_ECC">SAP ECC</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
                    SAP System *
                  </label>
                  {(() => {
                    const available = getActiveSystemsByServerType(systems, activateServerType);
                    const chosen = available.find((s) => s.id === activateSystemId);
                    const detectedMod = chosen?.sap_module || detectSapModuleFromSystemName(chosen?.system_name);
                    return (
                      <>
                        <select
                          value={activateSystemId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setActivateSystemId(nextId);
                            const sys = available.find((s) => s.id === nextId);
                            if (sys?.default_client) setActivateClient(sys.default_client);
                          }}
                          className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
                        >
                          {available.length === 0 ? (
                            <option value="">-- No Active Systems --</option>
                          ) : (
                            available.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.system_name} ({s.sid})
                              </option>
                            ))
                          )}
                        </select>
                        {detectedMod && (
                          <p className="text-[10px] text-indigo-700 font-semibold mt-1">
                            Module: {detectedMod}
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
                <Input
                  label="SAP Client *"
                  value={activateClient}
                  onChange={(e) => setActivateClient(e.target.value)}
                  placeholder="e.g. 100 or 800"
                  maxLength={10}
                  required
                />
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
        const selectedPayment =
          renewVerifiedPayments.find((p) => p.id === renewSelectedPaymentId) || renewVerifiedPayments[0];
        const renewalMonths =
          Number(selectedPayment?.server_validity_months) ||
          plan?.defaultValidityMonths ||
          (renewAlloc.server_type === 'SAP_ECC' ? 3 : 1);
        const renewalAmount = selectedPayment
          ? Number(selectedPayment.amount_paid)
          : renewAlloc.server_type
          ? calculateServerFeeAmount(renewAlloc.server_type as SapServerTypeCode, renewalMonths)
          : 0;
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
                    {selectedPayment
                      ? `${getServerValidityLabel(renewalMonths)} — ₹${renewalAmount.toLocaleString('en-IN')}`
                      : `${getSapServerTypeLabel(renewAlloc.server_type)} (1, 3, 6, or 12 Months)`}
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
                    Record and verify a Server Fee payment (1, 3, 6, or 12 months) first — paid renewals never reduce course outstanding.
                  </p>
                  <Link
                    href={`/students/${encodeURIComponent(renewAlloc.student_id)}`}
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
                          {p.receipt_number || p.id} — ₹{p.amount_paid} ({p.server_validity_months || renewalMonths}m) • {p.payment_date}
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
    </div>
  );
}
