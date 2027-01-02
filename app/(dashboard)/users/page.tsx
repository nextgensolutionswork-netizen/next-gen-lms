'use client';

import { getRoleLabel } from '@/lib/utils/role-labels';
import * as React from 'react';
import {
  Users,
  Shield,
  Plus,
  Mail,
  Phone,
  CheckCircle,
  Key,
  Edit2,
  UserCheck,
  UserX,
  RefreshCw,
  Search,
  Copy,
  AlertTriangle,
  AlertCircle,
  ShieldAlert,
  Send,
  Link as LinkIcon,
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Pagination, paginateItems } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { PhoneInput } from '@/components/ui/phone-input';
import { Modal } from '@/components/ui/modal';
import { CourseMultiSelect } from '@/components/ui/course-multi-select';
import { store } from '@/lib/services/data-store';
import { getCourses } from '@/lib/services/academics-service';
import { isCourseRestrictedRole } from '@/lib/auth/rbac';
import { UserProfile, UserRole, Course } from '@/types';
import { dispatchMultiChannelNotification } from '@/lib/services/notification-service';
import { formatDate } from '@/lib/utils/formatters';
import { getCanonicalPhoneDigits, validatePhoneNumber, parseStoredPhone } from '@/lib/utils/phone-validation';
import { validateEmailAddress } from '@/lib/utils/email-validation';
import { useAuth } from '@/components/providers/auth-provider';

export default function UsersPage() {
  const { role: currentRole, user: currentUser, hasPermission } = useAuth();
  const [users, setUsers] = React.useState<UserProfile[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [isAddModal, setIsAddModal] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const [activeTab, setActiveTab] = React.useState<'staff' | 'students'>('staff');
  const [roleFilter, setRoleFilter] = React.useState<string>('All');
  const [statusFilter, setStatusFilter] = React.useState<string>('All');
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  const canManageUsers =
    currentRole === 'admin' ||
    currentRole === 'super_admin' ||
    hasPermission('users:write') ||
    hasPermission('all:manage');

  // New User Form state
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [emailError, setEmailError] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [phoneCountryCode, setPhoneCountryCode] = React.useState('+91');
  const [phoneError, setPhoneError] = React.useState('');
  const [role, setRole] = React.useState<UserRole | ''>('');
  const [roleError, setRoleError] = React.useState<string>('');
  const [initialPassword, setInitialPassword] = React.useState('');
  const [createSuccessMsg, setCreateSuccessMsg] = React.useState<string | null>(null);
  const [courses, setCourses] = React.useState<Course[]>(store.courses || []);
  const [assignedCourseIds, setAssignedCourseIds] = React.useState<string[]>([]);
  const [courseScopeError, setCourseScopeError] = React.useState<string | null>(null);

  // Edit User Form state
  const [isEditModal, setIsEditModal] = React.useState(false);
  const [editingUser, setEditingUser] = React.useState<UserProfile | null>(null);
  const [editName, setEditName] = React.useState('');
  const [editEmail, setEditEmail] = React.useState('');
  const [editEmailError, setEditEmailError] = React.useState('');
  const [editPhone, setEditPhone] = React.useState('');
  const [editPhoneCountryCode, setEditPhoneCountryCode] = React.useState('+91');
  const [editPhoneError, setEditPhoneError] = React.useState('');
  const [editRole, setEditRole] = React.useState<UserRole>('trainer');
  const [editCourseIds, setEditCourseIds] = React.useState<string[]>([]);
  const [editCourseScopeError, setEditCourseScopeError] = React.useState<string | null>(null);

  // Password Reset & Link Dispatch state
  const [isResetModal, setIsResetModal] = React.useState(false);
  const [resettingUser, setResettingUser] = React.useState<UserProfile | null>(null);
  const [resetTab, setResetTab] = React.useState<'link' | 'password'>('link');
  const [resetLink, setResetLink] = React.useState('');
  const [isDispatching, setIsDispatching] = React.useState(false);
  const [dispatchSuccessMsg, setDispatchSuccessMsg] = React.useState<string | null>(null);
  const [linkCopied, setLinkCopied] = React.useState(false);
  const [newPassword, setNewPassword] = React.useState('');
  const [resetSuccess, setResetSuccess] = React.useState(false);

  const refreshList = async () => {
    try {
      const res = await fetch('/api/users', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.success && Array.isArray(data.users)) {
        setUsers(data.users);
      } else {
        setUsers([]);
      }
    } catch {
      setUsers([]);
    } finally {
      setIsLoading(false);
    }
  };

  React.useEffect(() => {
    void (async () => {
      await Promise.all([
        refreshList(),
        getCourses()
          .then((list) => {
            if (Array.isArray(list) && list.length > 0) {
              setCourses(list);
            }
          })
          .catch(() => undefined),
      ]);
    })();
  }, []);

  const staffCount = React.useMemo(
    () => users.filter((u) => u.role !== 'student').length,
    [users]
  );
  const studentCount = React.useMemo(
    () => users.filter((u) => u.role === 'student').length,
    [users]
  );

  const filteredUsers = React.useMemo(() => {
    return users.filter((u) => {
      const matchesTab = activeTab === 'students' ? u.role === 'student' : u.role !== 'student';
      if (!matchesTab) return false;

      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        u.full_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        Boolean(u.phone && u.phone.includes(q));

      const matchesRole = activeTab === 'students' || roleFilter === 'All' || u.role === roleFilter;
      const matchesStatus =
        statusFilter === 'All' ||
        (statusFilter === 'Active' && u.is_active) ||
        (statusFilter === 'Deactivated' && !u.is_active);

      return matchesSearch && matchesRole && matchesStatus;
    });
  }, [users, activeTab, search, roleFilter, statusFilter]);

  const { page, pageSize, setPage, setPageSize, resetPage } = usePagination();
  const isFirstUserFilterRun = React.useRef(true);
  React.useEffect(() => {
    if (isFirstUserFilterRun.current) {
      isFirstUserFilterRun.current = false;
      return;
    }
    resetPage();
  }, [activeTab, search, roleFilter, statusFilter, resetPage]);
  const pagedUsers = React.useMemo(
    () => paginateItems(filteredUsers, page, pageSize),
    [filteredUsers, page, pageSize]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !email) return;

    if (!role) {
      setRoleError('Please select a User Role before adding a member.');
      return;
    }
    setRoleError('');

    const emailCheck = validateEmailAddress(email, 'Email address', true);
    if (!emailCheck.isValid) {
      setEmailError(emailCheck.error || 'Please enter a valid email address.');
      return;
    }
    setEmailError('');

    let normalizedPhone: string | undefined = undefined;
    if (phone.trim()) {
      const pCheck = validatePhoneNumber(phoneCountryCode, phone, 'Phone Number', false);
      if (!pCheck.isValid) {
        setPhoneError(pCheck.error || 'Please enter a valid phone number.');
        return;
      }
      normalizedPhone = pCheck.normalized || phone;
    }
    setPhoneError('');
    setActionError(null);
    setCreateSuccessMsg(null);

    const trimmedPwd = initialPassword.trim();
    if (!trimmedPwd) {
      setActionError('Initial password is required.');
      return;
    }
    if (trimmedPwd.length < 8) {
      setActionError('Initial password must be at least 8 characters long.');
      return;
    }

    if (role && isCourseRestrictedRole(role) && assignedCourseIds.length === 0) {
      setCourseScopeError('Please assign at least one course scope for this role.');
      return;
    }
    setCourseScopeError(null);

    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: name,
          email,
          phone: normalizedPhone || '',
          role,
          assigned_course_ids: role && isCourseRestrictedRole(role) ? assignedCourseIds : [],
          ...(trimmedPwd ? { password: trimmedPwd } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to create user.');
      }
      if (data.user && !store.users.some((u) => u.id === data.user.id)) {
        store.users.push(data.user);
      }
      if (data.password_reset_required) {
        setCreateSuccessMsg(
          `User created for ${email.trim().toLowerCase()}. Invite email could not be sent; initiate a password reset before first login.`
        );
      } else {
        setCreateSuccessMsg(`User created for ${email.trim().toLowerCase()}.`);
      }
      setIsAddModal(false);
      setName('');
      setEmail('');
      setPhone('');
      setPhoneCountryCode('+91');
      setPhoneError('');
      setRole('');
      setRoleError('');
      setInitialPassword('');
      setAssignedCourseIds([]);
      setCourseScopeError(null);
      refreshList();
    } catch (err: any) {
      setActionError(err.message || 'Failed to create user.');
    }
  };

  const openEditModal = (u: UserProfile) => {
    setActionError(null);
    if (currentRole !== 'super_admin' && u.role === 'super_admin') {
      setActionError('Access Denied: Administrators cannot modify Super Administrator accounts.');
      return;
    }
    setEditingUser(u);
    setEditName(u.full_name);
    setEditEmail(u.email);
    const parsed = parseStoredPhone(u.phone || '');
    setEditPhoneCountryCode(parsed.dialCode || '+91');
    setEditPhone(parsed.nationalNumber);
    setEditPhoneError('');
    setEditRole(u.role);
    setEditCourseIds(Array.isArray(u.assigned_course_ids) ? u.assigned_course_ids : []);
    setEditCourseScopeError(null);
    setIsEditModal(true);
  };

  const handleEditSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setActionError(null);

    // Target Super Admin defense
    if (currentRole !== 'super_admin' && editingUser.role === 'super_admin') {
      setActionError('Access Denied: Administrators cannot modify Super Administrator accounts.');
      return;
    }

    // Privilege escalation defense: non-super_admin cannot elevate to super_admin
    if (currentRole !== 'super_admin' && editRole === 'super_admin') {
      setActionError('Privilege Escalation Blocked: Only Super Administrators can grant the Super Admin role.');
      return;
    }

    // Self-demotion defense: cannot change own role
    if (
      (editingUser.id === currentUser?.id || editingUser.email.toLowerCase() === currentUser?.email?.toLowerCase()) &&
      editRole !== editingUser.role
    ) {
      setActionError('Self-Demotion Blocked: You cannot modify administrator rights on your own active account.');
      return;
    }

    const emailCheck = validateEmailAddress(editEmail, 'Email address', true);
    if (!emailCheck.isValid) {
      setEditEmailError(emailCheck.error || 'Please enter a valid email address.');
      return;
    }
    setEditEmailError('');

    let normalizedPhone: string | undefined = undefined;
    if (editPhone.trim()) {
      const pCheck = validatePhoneNumber(editPhoneCountryCode, editPhone, 'Phone Number', false);
      if (!pCheck.isValid) {
        setEditPhoneError(pCheck.error || 'Please enter a valid phone number.');
        return;
      }
      normalizedPhone = pCheck.normalized || editPhone;
    }
    setEditPhoneError('');

    if (isCourseRestrictedRole(editRole) && editCourseIds.length === 0) {
      setEditCourseScopeError('Please assign at least one course scope for this role.');
      return;
    }
    setEditCourseScopeError(null);

    try {
      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingUser.id,
          full_name: editName,
          email: editEmail,
          phone: normalizedPhone || '',
          role: editRole,
          assigned_course_ids: isCourseRestrictedRole(editRole) ? editCourseIds : [],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update user.');
      }
      if (data.user) {
        const idx = store.users.findIndex((u) => u.id === data.user.id);
        if (idx !== -1) store.users[idx] = data.user;
      }
      refreshList();
      setIsEditModal(false);
      setEditingUser(null);
    } catch (err: any) {
      setActionError(err.message || 'Failed to update user profile.');
    }
  };

  const handleToggleActive = async (u: UserProfile) => {
    setActionError(null);
    if (currentRole !== 'super_admin' && u.role === 'super_admin') {
      setActionError('Access Denied: Administrators cannot deactivate Super Administrator accounts.');
      return;
    }
    // Self-deactivation defense
    if (u.id === currentUser?.id || u.email.toLowerCase() === currentUser?.email?.toLowerCase()) {
      setActionError('Action Prohibited: You cannot deactivate your own active session account.');
      return;
    }

    try {
      const willBeActive = !u.is_active;
      const res = await fetch('/api/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: u.id, is_active: willBeActive }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update user status.');
      }
      if (data.user) {
        setUsers((prev) => prev.map((usr) => (usr.id === data.user.id ? data.user : usr)));
      }
      refreshList();
    } catch (err: any) {
      setActionError(err.message || 'Failed to update user status.');
    }
  };

  const openResetModal = (u: UserProfile) => {
    setActionError(null);
    if (currentRole !== 'super_admin' && u.role === 'super_admin') {
      setActionError('Access Denied: Administrators cannot reset credentials for Super Administrator accounts.');
      return;
    }
    setResettingUser(u);
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    const token = `rst_${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    const allowedOrigins = new Set([
      'https://lms.next-generpsolutions.com',
      'https://next-gen-lms-omega.vercel.app',
    ]);
    const candidateOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const origin = allowedOrigins.has(candidateOrigin)
      ? candidateOrigin
      : 'https://lms.next-generpsolutions.com';
    const link = `${origin}/login?reset_token=${encodeURIComponent(token)}&email=${encodeURIComponent(u.email)}`;
    setResetLink(link);
    setNewPassword('');
    setResetSuccess(false);
    setDispatchSuccessMsg(null);
    setCopied(false);
    setLinkCopied(false);
    setResetTab('link');
    setIsResetModal(true);
  };

  const handleCopyResetLink = () => {
    if (navigator?.clipboard && resetLink) {
      navigator.clipboard.writeText(resetLink);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2500);
    }
  };

  const handleDispatchResetLink = async () => {
    if (!resettingUser || !resetLink) return;
    setIsDispatching(true);
    setDispatchSuccessMsg(null);
    setActionError(null);

    try {
      await dispatchMultiChannelNotification({
        userId: resettingUser.id,
        recipientName: resettingUser.full_name,
        recipientEmail: resettingUser.email,
        recipientPhone: resettingUser.phone,
        title: 'Action Required: Next-Gen ERP Password Reset',
        message: `Hello ${resettingUser.full_name}, an administrator requested a password reset for your account (${resettingUser.email}). Set your password: ${resetLink}`,
        category: 'general',
        type: 'warning',
        channels: ['in_app', 'email'],
        actionUrl: resetLink,
        metadata: {
          resetLink,
          htmlTemplate: `
            <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 580px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
              <div style="background-color: #0A6ED1; padding: 22px; text-align: center; color: #ffffff;">
                <h1 style="margin: 0; font-size: 20px; font-weight: 800;">NEXT-GEN ERP SOLUTIONS</h1>
                <p style="margin: 4px 0 0; font-size: 13px; opacity: 0.9;">Secure Password Reset Request</p>
              </div>
              <div style="padding: 24px; color: #1e293b; line-height: 1.6;">
                <p style="font-size: 15px; margin-top: 0;">Hello <strong>${resettingUser.full_name}</strong>,</p>
                <p style="font-size: 14px; color: #475569;">
                  An administrator has initiated a password reset for your account (<code style="background: #f1f5f9; padding: 2px 6px; border-radius: 4px;">${resettingUser.email}</code>).
                </p>
                <div style="text-align: center; margin: 26px 0;">
                  <a href="${resetLink}" style="background-color: #0A6ED1; color: #ffffff; padding: 12px 28px; font-size: 14px; font-weight: 700; text-decoration: none; border-radius: 6px; display: inline-block;">
                    Reset Account Password
                  </a>
                </div>
                <p style="font-size: 12px; color: #64748b;">
                  Alternatively, copy and paste this link into your browser:<br/>
                  <a href="${resetLink}" style="color: #0A6ED1; word-break: break-all;">${resetLink}</a>
                </p>
                <p style="font-size: 11px; color: #94a3b8; margin-bottom: 0;">
                  This link expires in 24 hours. If you did not request this, please notify your administrator.
                </p>
              </div>
            </div>
          `,
        },
      });

      if (!store.auditLogs) store.auditLogs = [];
      store.auditLogs.unshift({
        id: `aud-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        user_id: currentUser?.id || 'usr-admin',
        user_name: currentUser?.full_name || 'Administrator',
        user_role: currentRole,
        action: 'PASSWORD_RESET_LINK_TRIGGERED',
        module: 'SECURITY',
        record_id: resettingUser.id,
        new_value: {
          recipient_email: resettingUser.email,
          dispatched_by: currentUser?.id || 'usr-admin',
          reset_link: resetLink,
        },
        created_at: new Date().toISOString(),
      });
      store.persist();

      setDispatchSuccessMsg(`Password reset link successfully dispatched to ${resettingUser.email} via Resend email & in-app notification!`);
    } catch (err: any) {
      console.error('Failed to dispatch reset link:', err);
      setActionError('Could not dispatch reset email automatically. Please copy the direct reset link.');
    } finally {
      setIsDispatching(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resettingUser || !newPassword) return;

    try {
      const res = await fetch('/api/users/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: resettingUser.id,
          new_password: newPassword,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to apply new password.');
      }

      refreshList();
      setResetSuccess(true);
    } catch (err: any) {
      setActionError(err.message || 'Failed to apply new password.');
    }
  };

  const handleCopyPassword = () => {
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(newPassword);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const canAccessUsers =
    currentRole === 'admin' ||
    currentRole === 'super_admin' ||
    hasPermission('users:read') ||
    hasPermission('users:manage') ||
    hasPermission('all:manage');

  if (!canAccessUsers) {
    return (
      <div className="p-8 max-w-xl mx-auto text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-bold text-slate-800">Access Restricted</h2>
        <p className="text-sm text-slate-500">
          Faculty & Staff directory and security configuration are strictly restricted to Super Administrators and Administrators.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Faculty & Staff RBAC Administration</h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage user roles, trainer course assignments, and permission boundaries with default-deny security.
          </p>
        </div>
        {canManageUsers && (
          <Button
            variant="sap"
            size="sm"
            onClick={() => {
              setActionError(null);
              setRole('');
              setRoleError('');
              setIsAddModal(true);
            }}
            className="text-xs flex items-center space-x-1"
          >
            <Plus className="h-4 w-4" />
            <span>Add Member</span>
          </Button>
        )}
      </div>

      {createSuccessMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-lg text-emerald-800 text-xs flex items-center justify-between gap-2 animate-in fade-in">
          <span className="font-semibold">{createSuccessMsg}</span>
          <button
            type="button"
            onClick={() => setCreateSuccessMsg(null)}
            className="text-emerald-700 hover:underline font-medium shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div className="p-3 bg-rose-50 border border-rose-300 rounded-lg text-rose-800 text-xs flex items-center space-x-2 animate-in fade-in">
          <AlertCircle className="h-4 w-4 text-rose-600 flex-shrink-0" />
          <span className="font-semibold">{actionError}</span>
        </div>
      )}

      {/* Staff / Students Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => {
            setActiveTab('staff');
            setRoleFilter('All');
          }}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            activeTab === 'staff'
              ? 'bg-[#0A6ED1] text-white shadow-xs'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          Staff ({staffCount})
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('students');
            setRoleFilter('All');
          }}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            activeTab === 'students'
              ? 'bg-[#0A6ED1] text-white shadow-xs'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          Students ({studentCount})
        </button>
      </div>

      {/* Search & Filters Bar */}
      <Card className="p-3">
        <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder={
                activeTab === 'students'
                  ? 'Search students by name, email, or phone...'
                  : 'Search staff by name, email, or phone...'
              }
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            />
          </div>

          <div className="flex items-center space-x-2 w-full sm:w-auto overflow-x-auto">
            {activeTab === 'staff' && (
              <>
                <span className="text-xs text-slate-500 font-medium">Role:</span>
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-slate-800 font-medium"
                >
                  <option value="All">All Roles ({staffCount})</option>
                  <option value="super_admin">Super Admin</option>
                  <option value="admin">{getRoleLabel('admin')}</option>
                  <option value="trainer">Trainer</option>
                  <option value="accountant">Accountant</option>
                  <option value="counsellor_lead">Counsellor Lead</option>
                  <option value="counsellor">{getRoleLabel('counsellor')}</option>
                  <option value="placement_coordinator">Placement Head</option>
                  <option value="support">Academic Support</option>
                  <option value="onboarding_team">Onboarding Team</option>
                  <option value="consultant">Consultant (Mock Interviews)</option>
                </select>
              </>
            )}

            <span className="text-xs text-slate-500 font-medium ml-2">Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1 text-slate-800 font-medium"
            >
              <option value="All">All Statuses</option>
              <option value="Active">Active Only</option>
              <option value="Deactivated">Deactivated Only</option>
            </select>
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-3.5 py-2.5">User Name</th>
                  <th className="px-3.5 py-2.5">Email & Phone</th>
                  <th className="px-3.5 py-2.5">Role</th>
                  <th className="px-3.5 py-2.5">Assigned Scope / Courses</th>
                  <th className="px-3.5 py-2.5">Account Status</th>
                  <th className="px-3.5 py-2.5">Joined Date</th>
                  {canManageUsers && <th className="px-3.5 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {isLoading ? (
                  <TableSkeleton columns={canManageUsers ? 7 : 6} rows={6} />
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={canManageUsers ? 7 : 6} className="px-3.5 py-8 text-center text-slate-400">
                      {activeTab === 'students'
                        ? 'No students found matching criteria.'
                        : 'No staff members found matching criteria.'}
                    </td>
                  </tr>
                ) : (
                  pagedUsers.items.map((u) => {
                    const assignedCourses = (u.assigned_course_ids || [])
                      .map((id) => (store.courses || []).find((c) => c.id === id)?.course_name)
                      .filter(Boolean);

                    return (
                      <tr key={u.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-3.5 py-2.5 font-semibold text-slate-900 whitespace-nowrap">{u.full_name}</td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <p className="text-slate-800 text-xs font-medium">{u.email}</p>
                          {u.phone ? (
                            <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500 whitespace-nowrap">
                              <span>{u.phone}</span>
                              <a
                                href={`https://wa.me/${getCanonicalPhoneDigits('+91', u.phone)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`Chat on WhatsApp (${u.phone})`}
                                className="h-5 w-5 rounded-full bg-[#25D366]/10 text-[#25D366] hover:bg-[#25D366] hover:text-white flex items-center justify-center transition-all shrink-0 border border-[#25D366]/30 shadow-2xs"
                              >
                                <svg className="h-3 w-3 fill-current" viewBox="0 0 24 24">
                                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
                                </svg>
                              </a>
                            </div>
                          ) : (
                            <span className="text-[10px] text-slate-400 mt-0.5 block">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <Badge
                            variant={
                              u.role === 'super_admin'
                                ? 'default'
                                : u.role === 'accountant'
                                  ? 'warning'
                                  : u.role === 'trainer'
                                    ? 'info'
                                    : 'secondary'
                            }
                            className="capitalize font-medium text-[11px]"
                          >
                            {getRoleLabel(u.role)}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-700 whitespace-nowrap">
                          {u.role === 'trainer' ? (
                            assignedCourses.length > 0 ? (
                              <span className="font-medium text-blue-700 text-xs">{assignedCourses.join(', ')}</span>
                            ) : (
                              <span className="text-rose-600 italic text-xs">No courses assigned (Zero access)</span>
                            )
                          ) : u.role === 'accountant' ? (
                            <span className="text-slate-500 italic text-xs">Financial ledger & receipts only</span>
                          ) : u.role === 'support' ? (
                            <span className="text-cyan-700 font-medium text-xs">Academic Doubts & Helpdesk Lead</span>
                          ) : u.role === 'onboarding_team' ? (
                            <span className="text-teal-700 font-medium text-xs">Student Onboarding & LMS Activation</span>
                          ) : u.role === 'consultant' ? (
                            <span className="text-indigo-700 font-medium text-xs">Mock Interviews &amp; Student Tracking</span>
                          ) : u.role === 'placement_coordinator' ? (
                            <span className="text-purple-700 font-medium text-xs">Job Openings & Placements</span>
                          ) : u.role === 'counsellor' ? (
                            <span className="text-amber-700 font-medium text-xs">CRM Leads & Admissions</span>
                          ) : u.role === 'student' ? (
                            <span className="text-emerald-700 font-medium text-xs">Student Learning Portal</span>
                          ) : (
                            <span className="text-slate-500 italic text-xs">Full Enterprise Scope</span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => canManageUsers && handleToggleActive(u)}
                            disabled={!canManageUsers || u.id === currentUser?.id || u.email.toLowerCase() === currentUser?.email?.toLowerCase() || (currentRole !== 'super_admin' && u.role === 'super_admin')}
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold transition-all ${u.is_active
                                ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                                : 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                              } ${!canManageUsers || u.id === currentUser?.id || u.email.toLowerCase() === currentUser?.email?.toLowerCase() || (currentRole !== 'super_admin' && u.role === 'super_admin')
                                ? 'opacity-80 cursor-default'
                                : 'cursor-pointer hover:shadow-xs'
                              }`}
                            title={
                              currentRole !== 'super_admin' && u.role === 'super_admin'
                                ? 'Super Administrator accounts can only be managed by Super Administrators'
                                : u.id === currentUser?.id || u.email.toLowerCase() === currentUser?.email?.toLowerCase()
                                  ? 'Cannot deactivate your own active session'
                                  : canManageUsers
                                    ? (u.is_active ? 'Click to deactivate user' : 'Click to activate user')
                                    : undefined
                            }
                          >
                            <span className={`h-1.5 w-1.5 rounded-full mr-1.5 ${u.is_active ? 'bg-emerald-600' : 'bg-rose-600'}`} />
                            {u.is_active ? 'Active' : 'Deactivated'}
                          </button>
                        </td>
                        <td className="px-3.5 py-2.5 text-slate-500 whitespace-nowrap text-xs">{formatDate(u.created_at)}</td>
                        {canManageUsers && (
                          <td className="px-3.5 py-2.5 text-right space-x-1 whitespace-nowrap">
                            <button
                              onClick={() => openEditModal(u)}
                              disabled={currentRole !== 'super_admin' && u.role === 'super_admin'}
                              className={`p-1 rounded ${currentRole !== 'super_admin' && u.role === 'super_admin'
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : 'text-slate-600 hover:text-blue-600 hover:bg-slate-100'
                                }`}
                              title={
                                currentRole !== 'super_admin' && u.role === 'super_admin'
                                  ? 'Super Administrator accounts can only be edited by Super Administrators'
                                  : 'Edit Role & Courses'
                              }
                              aria-label={`Edit ${u.full_name}`}
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => openResetModal(u)}
                              disabled={currentRole !== 'super_admin' && u.role === 'super_admin'}
                              className={`p-1 rounded ${currentRole !== 'super_admin' && u.role === 'super_admin'
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : 'text-blue-600 hover:text-blue-800 hover:bg-blue-50'
                                }`}
                              title={
                                currentRole !== 'super_admin' && u.role === 'super_admin'
                                  ? 'Super Administrator credentials can only be reset by Super Administrators'
                                  : 'Reset Password'
                              }
                              aria-label={`Reset password for ${u.full_name}`}
                            >
                              <Key className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => handleToggleActive(u)}
                              disabled={u.id === currentUser?.id || u.email.toLowerCase() === currentUser?.email?.toLowerCase() || (currentRole !== 'super_admin' && u.role === 'super_admin')}
                              className={`p-1 rounded ${currentRole !== 'super_admin' && u.role === 'super_admin'
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : u.is_active
                                    ? 'text-emerald-600 hover:text-rose-600 hover:bg-rose-50'
                                    : 'text-rose-600 hover:text-emerald-600 hover:bg-emerald-50'
                                } ${u.id === currentUser?.id || u.email.toLowerCase() === currentUser?.email?.toLowerCase()
                                  ? 'opacity-40 cursor-not-allowed'
                                  : ''
                                }`}
                              title={
                                u.id === currentUser?.id || u.email.toLowerCase() === currentUser?.email?.toLowerCase()
                                  ? 'Cannot deactivate your own active session'
                                  : u.is_active
                                    ? 'Deactivate User'
                                    : 'Activate User'
                              }
                              aria-label={u.is_active ? `Deactivate ${u.full_name}` : `Activate ${u.full_name}`}
                            >
                              {u.is_active ? <UserCheck className="h-3.5 w-3.5" /> : <UserX className="h-3.5 w-3.5" />}
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            page={pagedUsers.page}
            pageSize={pagedUsers.pageSize}
            totalItems={pagedUsers.totalItems}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            itemLabel="users"
          />
        </CardContent>
      </Card>

      {/* Edit User Modal */}
      <Modal
        isOpen={isEditModal}
        onClose={() => setIsEditModal(false)}
        title="Edit User Profile & RBAC Role"
        description="Update administrative roles and course scoping assignments."
      >
        <form onSubmit={handleEditSave} className="space-y-4 text-xs">
          <Input
            label="Full Name *"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            required
          />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Input
                label="Email Address *"
                type="email"
                value={editEmail}
                onChange={(e) => {
                  setEditEmail(e.target.value);
                  if (editEmailError) setEditEmailError('');
                }}
                required
              />
              {editEmailError && <p className="text-xs text-rose-500 font-medium mt-1">{editEmailError}</p>}
            </div>
            <PhoneInput
              label="Phone Number"
              countryCode={editPhoneCountryCode}
              onCountryCodeChange={(code) => setEditPhoneCountryCode(code)}
              phoneNumber={editPhone}
              onPhoneNumberChange={(val) => {
                setEditPhone(val);
                if (editPhoneError) setEditPhoneError('');
              }}
              error={editPhoneError}
              placeholder="98765 43210"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
              Assigned Role *
            </label>
            <select
              value={editRole}
              onChange={(e) => setEditRole(e.target.value as UserRole)}
              disabled={editingUser?.id === currentUser?.id || editingUser?.email?.toLowerCase() === currentUser?.email?.toLowerCase()}
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 font-semibold disabled:bg-slate-100 disabled:text-slate-500"
            >
              {currentRole === 'super_admin' && <option value="super_admin">Super Admin / Director</option>}
              <option value="admin">{getRoleLabel('admin')}</option>
              <option value="onboarding_team">Student Onboarding Specialist</option>
              <option value="trainer">Trainer (Assigned Courses Only)</option>
              <option value="support">Academic Support Mentor</option>
              <option value="accountant">Accountant (Financial Ledgers Only)</option>
              <option value="counsellor_lead">Counsellor Lead</option>
              <option value="counsellor">{getRoleLabel('counsellor')} (CRM & Admissions)</option>
              <option value="placement_coordinator">Placement Coordinator</option>
              <option value="consultant">Consultant (Mock Interviews)</option>
              <option value="student">Student Account</option>
            </select>
            {(editingUser?.id === currentUser?.id || editingUser?.email?.toLowerCase() === currentUser?.email?.toLowerCase()) && (
              <p className="text-[10px] text-amber-600 font-medium mt-1">
                Self-demotion prevention: You cannot modify your own administrative role.
              </p>
            )}
          </div>

          {isCourseRestrictedRole(editRole) && (
            <CourseMultiSelect
              label="Assign Course Scope(s) *"
              courses={courses}
              selectedIds={editCourseIds}
              onChange={(nextIds) => {
                setEditCourseIds(nextIds);
                if (nextIds.length > 0) setEditCourseScopeError(null);
              }}
              error={editCourseScopeError}
              helperText="Default-deny enforcement: Course-restricted roles can strictly access only their assigned courses."
            />
          )}

          <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsEditModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="sap" size="sm">
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reset Password & Link Modal */}
      <Modal
        isOpen={isResetModal}
        onClose={() => setIsResetModal(false)}
        title="Administrative Password Management"
        description={`Manage credentials and trigger reset links for ${resettingUser?.full_name || 'user'}.`}
      >
        <div className="space-y-4 text-xs">
          {/* Action Tabs */}
          <div className="flex border-b border-slate-200">
            <button
              type="button"
              onClick={() => { setResetTab('link'); setDispatchSuccessMsg(null); }}
              className={`pb-2.5 px-3 text-xs font-semibold flex items-center space-x-1.5 border-b-2 transition-colors ${resetTab === 'link'
                  ? 'border-[#0A6ED1] text-[#0A6ED1]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
            >
              <Send className="h-3.5 w-3.5" />
              <span>Trigger Reset Link</span>
            </button>
            <button
              type="button"
              onClick={() => { setResetTab('password'); setDispatchSuccessMsg(null); }}
              className={`pb-2.5 px-3 text-xs font-semibold flex items-center space-x-1.5 border-b-2 transition-colors ${resetTab === 'password'
                  ? 'border-[#0A6ED1] text-[#0A6ED1]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
            >
              <Key className="h-3.5 w-3.5" />
              <span>Assign Temp Password</span>
            </button>
          </div>

          {resetTab === 'link' ? (
            <div className="space-y-3.5 pt-1">
              {dispatchSuccessMsg && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg font-medium flex items-center space-x-2">
                  <CheckCircle className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                  <span>{dispatchSuccessMsg}</span>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Secure Password Reset URL (Valid for 24 Hours)
                </label>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    readOnly
                    value={resetLink}
                    className="flex-1 font-mono text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 select-all"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleCopyResetLink}
                    className="text-xs flex items-center space-x-1 flex-shrink-0"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>{linkCopied ? 'Copied!' : 'Copy Link'}</span>
                  </Button>
                </div>
              </div>

              <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-blue-900 text-[11px] leading-relaxed">
                Clicking <strong>Dispatch Reset Email & Alert</strong> dispatches an immediate email via Resend to <strong>{resettingUser?.email}</strong> and issues an in-app security notification.
              </div>

              <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
                <Button type="button" variant="outline" size="sm" onClick={() => setIsResetModal(false)}>
                  Close
                </Button>
                <Button
                  type="button"
                  variant="sap"
                  size="sm"
                  disabled={isDispatching}
                  onClick={handleDispatchResetLink}
                  className="flex items-center space-x-1.5"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{isDispatching ? 'Dispatching...' : 'Dispatch Reset Email & Alert'}</span>
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleResetPasswordSubmit} className="space-y-4 pt-1">
              {resetSuccess ? (
                <div className="space-y-3">
                  <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg font-semibold flex items-center space-x-2">
                    <CheckCircle className="h-4 w-4 text-emerald-600 flex-shrink-0" />
                    <span>Password successfully reset and credentials updated!</span>
                  </div>
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                    <p className="text-[11px] text-slate-600">
                      Temporary Password for <strong>{resettingUser?.full_name}</strong>:
                    </p>
                    <div className="flex items-center space-x-2">
                      <code className="font-mono text-sm font-bold bg-white px-2.5 py-1 rounded border border-slate-300 text-blue-700 flex-1">
                        {newPassword}
                      </code>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleCopyPassword}
                        className="text-xs flex items-center space-x-1"
                      >
                        <Copy className="h-3 w-3" />
                        <span>{copied ? 'Copied!' : 'Copy'}</span>
                      </Button>
                    </div>
                  </div>
                  <div className="flex justify-end pt-2">
                    <Button type="button" variant="sap" size="sm" onClick={() => setIsResetModal(false)}>
                      Done
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <Input
                    label="New Temporary Password *"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                  <p className="text-[11px] text-slate-500">
                    User will be required to change password upon next authentication session.
                  </p>
                  <div className="flex justify-end space-x-2 pt-2 border-t border-slate-100">
                    <Button type="button" variant="outline" size="sm" onClick={() => setIsResetModal(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="sap" size="sm">
                      Apply New Password
                    </Button>
                  </div>
                </>
              )}
            </form>
          )}
        </div>
      </Modal>

      {/* Add Staff Modal */}
      <Modal
        isOpen={isAddModal}
        onClose={() => setIsAddModal(false)}
        title="Add Staff Member / Trainer"
        description="Assign RBAC roles and academic course scopes."
        footer={
          <div className="flex justify-end space-x-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsAddModal(false)}>
              Cancel
            </Button>
            <Button type="submit" form="create-user-form" variant="sap" size="sm" disabled={!role}>
              Add Member
            </Button>
          </div>
        }
      >
        <form id="create-user-form" onSubmit={handleCreate} className="space-y-4 text-xs">
          <Input
            label="Full Name *"
            placeholder="e.g. Manoj Verma"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />

          <div className="grid grid-cols-2 gap-3">
            <div>
              <Input
                label="Email Address *"
                type="email"
                placeholder="manoj@next-generpsolutions.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (emailError) setEmailError('');
                }}
                required
              />
              {emailError && <p className="text-xs text-rose-500 font-medium mt-1">{emailError}</p>}
            </div>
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
              placeholder="98765 43210"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1">
              User Role *
            </label>
            <select
              value={role}
              onChange={(e) => {
                setRole(e.target.value as UserRole | '');
                if (roleError) setRoleError('');
              }}
              required
              className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-800 font-semibold"
            >
              <option value="" disabled>
                Select User Role
              </option>
              {currentRole === 'super_admin' && <option value="super_admin">Super Admin / Director</option>}
              <option value="admin">{getRoleLabel('admin')}</option>
              <option value="onboarding_team">Student Onboarding Specialist</option>
              <option value="trainer">Trainer (Assigned Courses Only)</option>
              <option value="support">Academic Support Mentor</option>
              <option value="accountant">Accountant (Financial Ledgers Only)</option>
              <option value="counsellor_lead">Counsellor Lead</option>
              <option value="counsellor">{getRoleLabel('counsellor')} (CRM & Admissions)</option>
              <option value="placement_coordinator">Placement Coordinator</option>
              <option value="consultant">Consultant (Mock Interviews)</option>
              <option value="student">Student Account</option>
            </select>
            {roleError && <p className="text-xs text-rose-500 font-medium mt-1">{roleError}</p>}
          </div>

          <div>
            <Input
              label="Initial Password *"
              type="text"
              placeholder="Min 8 chars — sets password immediately for login"
              value={initialPassword}
              onChange={(e) => setInitialPassword(e.target.value)}
              minLength={8}
              required
            />
            <p className="text-[10px] text-slate-400 mt-1">
              Minimum 8 characters. The user can log in immediately with this password.
            </p>
          </div>

          {role && isCourseRestrictedRole(role) && (
            <CourseMultiSelect
              label="Assign Course Scope(s) *"
              courses={courses}
              selectedIds={assignedCourseIds}
              onChange={(nextIds) => {
                setAssignedCourseIds(nextIds);
                if (nextIds.length > 0) setCourseScopeError(null);
              }}
              error={courseScopeError}
              helperText="Default-deny enforcement: Course-restricted roles can strictly access only their assigned courses."
            />
          )}

        </form>
      </Modal>
    </div>
  );
}
