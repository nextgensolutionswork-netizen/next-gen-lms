'use client';

import { getRoleLabel } from '@/lib/utils/role-labels';
import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Users,
  GraduationCap,
  BookOpen,
  CalendarDays,
  CheckCircle,
  FileText,
  BadgeHelp,
  IndianRupee,
  Briefcase,
  ShieldAlert,
  Settings,
  Bell,
  Layers,
  Building2,
  ChevronDown,
  ChevronLeft,
  UserCheck,
  CreditCard,
  Receipt,
  Wallet,
  Server,
  BarChart3,
} from 'lucide-react';
import { UserRole } from '@/types';

interface SidebarProps {
  currentRole: UserRole;
  currentUserName: string;
  avatar?: string;
  className?: string;
  onToggleCollapse?: () => void;
  collapsed?: boolean;
}

export function Sidebar({
  currentRole,
  currentUserName,
  avatar,
  className = '',
  onToggleCollapse,
  collapsed = false,
}: SidebarProps) {
  const pathname = usePathname();
  const [searchQuery, setSearchQuery] = React.useState('');

  React.useEffect(() => {
    const syncSearch = () => {
      if (typeof window !== 'undefined') {
        setSearchQuery(window.location.search || '');
      }
    };
    const timer = setTimeout(syncSearch, 0);
    window.addEventListener('popstate', syncSearch);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', syncSearch);
    };
  }, [pathname]);

  const searchParams = React.useMemo(() => new URLSearchParams(searchQuery), [searchQuery]);
  const [openSection, setOpenSection] = React.useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      try {
        return window.localStorage.getItem('lms_sidebar_section') || 'onboarding';
      } catch {
        return 'onboarding';
      }
    }
    return 'onboarding';
  });
  const [serverAccessOpen, setServerAccessOpen] = React.useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        return window.localStorage.getItem('lms_sidebar_server_access') === '1';
      } catch {
        return false;
      }
    }
    return false;
  });
  const [onboardingCounts, setOnboardingCounts] = React.useState<{
    pending: number;
    overdue: number;
    pendingServerActivations: number;
    upcomingServerRenewals: number;
    expiredServerAccess: number;
  } | null>(null);

  const toggleSection = (section: string) => {
    setOpenSection((prev) => {
      const next = prev === section ? null : section;
      if (typeof window !== 'undefined') {
        try {
          if (next) window.localStorage.setItem('lms_sidebar_section', next);
          else window.localStorage.removeItem('lms_sidebar_section');
        } catch {
          // ignore storage errors
        }
      }
      return next;
    });
  };

  const toggleServerAccess = () => {
    setServerAccessOpen((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('lms_sidebar_server_access', next ? '1' : '0');
        } catch {
          // ignore storage errors
        }
      }
      return next;
    });
  };

  const currentView = searchParams?.get('view') || 'overview';
  const currentStatus = searchParams?.get('status') || '';
  const currentFilter = searchParams?.get('filter') || '';

  React.useEffect(() => {
    const timer = setTimeout(() => {
      if (pathname.startsWith('/onboarding')) {
        setOpenSection('onboarding');
        if (currentView === 'renewals') setServerAccessOpen(true);
      } else if (pathname.startsWith('/academics/sap-servers')) {
        setOpenSection('onboarding');
        setServerAccessOpen(true);
      } else if (pathname.startsWith('/crm')) setOpenSection('crm');
      else if (pathname.startsWith('/admissions') || pathname.startsWith('/students')) setOpenSection('admissions');
      else if (pathname.startsWith('/finance')) setOpenSection('finance');
      else if (pathname.startsWith('/academics') || pathname.startsWith('/batches') || pathname.startsWith('/courses')) setOpenSection('academics');
      else if (pathname.startsWith('/placement')) setOpenSection('placement');
      else if (pathname.startsWith('/portal')) setOpenSection('portal');
    }, 0);
    return () => clearTimeout(timer);
  }, [pathname, currentView]);

  const isActive = (path: string) => pathname === path || pathname.startsWith(`${path}/`);

  // RBAC Menu Filtering
  const isSuperAdmin = currentRole === 'super_admin';
  const isAdmin = isSuperAdmin || currentRole === 'admin';
  const isAccountant = isSuperAdmin || isAdmin || currentRole === 'accountant';
  const isCounsellor = currentRole === 'counsellor' || currentRole === 'counsellor_lead';
  const canAccessCrm = isAdmin || isCounsellor;
  const canAccessAccountsSection = isAccountant || isCounsellor;
  const canAccessFinancialManagement = isAccountant;
  const isTrainer = isSuperAdmin || isAdmin || currentRole === 'trainer';
  const isPlacement = isSuperAdmin || isAdmin || currentRole === 'placement_coordinator';
  const isSupport = isSuperAdmin || isAdmin || currentRole === 'support' || currentRole === 'trainer';
  const isOnboarding = isSuperAdmin || isAdmin || currentRole === 'onboarding_team';
  const isOnboardingOnly = currentRole === 'onboarding_team';
  const isConsultant = currentRole === 'consultant';
  const isStudent = currentRole === 'student';

  React.useEffect(() => {
    if (!isOnboarding) return;
    let active = true;
    const loadCounts = async () => {
      try {
        const res = await fetch('/api/onboarding/enterprise?summaryOnly=1', {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok) return;
        const json = await res.json();
        if (active && json?.success && json.kpis) {
          setOnboardingCounts({
            pending: json.kpis.pending,
            overdue: json.kpis.overdue,
            pendingServerActivations: json.kpis.pendingServerActivations,
            upcomingServerRenewals: json.kpis.upcomingServerRenewals,
            expiredServerAccess: json.kpis.expiredServerAccess,
          });
        }
      } catch {
        // leave null on error so stale/zero counts are never fabricated
      }
    };
    void loadCounts();
    const onUpdated = () => void loadCounts();
    window.addEventListener('lms:onboarding-updated', onUpdated);
    return () => {
      active = false;
      window.removeEventListener('lms:onboarding-updated', onUpdated);
    };
  }, [isOnboarding]);

  const linkClass = (active: boolean) =>
    `flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs transition-colors ${
      active ? 'bg-slate-800 text-white font-bold' : 'text-slate-300 hover:text-white hover:bg-slate-800'
    }`;

  return (
    <aside className={`w-64 flex-shrink-0 bg-slate-900 text-slate-200 border-r border-slate-800 flex flex-col h-screen sticky top-0 ${className}`}>
      {/* Brand Header */}
      <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/50">
        <div className="flex items-center space-x-3 min-w-0">
          <div className="h-10 w-10 rounded-lg bg-[#0A6ED1] flex items-center justify-center font-bold text-white shadow-md text-lg shrink-0">
            SAP
          </div>
          <div className="overflow-hidden">
            <h1 className="font-bold text-sm tracking-wide text-white truncate">NEXT-GEN ERP</h1>
            <p className="text-[10px] text-slate-400 font-medium truncate">LMS & Institute Management</p>
          </div>
        </div>
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors shrink-0"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto p-3 space-y-1 text-sm font-medium">
        {/* Student Navigation Shortcuts */}
        {isStudent && (
          <div className="space-y-1 pb-2 border-b border-slate-800 mb-2">
            <Link
              href="/portal"
              prefetch={false}
              className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
                pathname === '/portal'
                  ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <BookOpen className="h-4 w-4 text-blue-400" />
              <span>Student Learning Portal</span>
            </Link>
          </div>
        )}

        {/* Main Dashboard (Hidden for onboarding-only and student roles) */}
        {!isOnboardingOnly && !isStudent && (
          <Link
            href="/dashboard"
            className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
              pathname === '/dashboard' || pathname === '/'
                ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <LayoutDashboard className="h-4 w-4" />
            <span>Dashboard</span>
          </Link>
        )}

        {/* Student Onboarding Workspace (Onboarding Team, Admin, Super Admin) */}
        {isOnboarding && (
          <div className="space-y-1">
            {/* 1. Dashboard */}
            <Link
              href="/onboarding?view=overview"
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors mb-1 ${
                pathname === '/onboarding' && (!currentView || currentView === 'overview')
                  ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <div className="flex items-center space-x-3 min-w-0">
                <LayoutDashboard className="h-4 w-4 text-sky-400 shrink-0" />
                <span className="truncate">Onboarding Dashboard</span>
              </div>
            </Link>

            {/* 2. Student Onboarding (Training Workflow) */}
            <button
              type="button"
              onClick={() => toggleSection('onboarding')}
              title={collapsed ? 'Student Onboarding' : undefined}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors ${
                pathname === '/onboarding' && ['register', 'admissions', 'activities'].includes(currentView)
                  ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <div className="flex items-center space-x-3 min-w-0">
                <UserCheck className="h-4 w-4 text-teal-400 shrink-0" />
                <span className="truncate">Student Onboarding</span>
              </div>
              <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${openSection === 'onboarding' ? 'rotate-180' : ''}`} />
            </button>
            {openSection === 'onboarding' && (
              <div className="pl-7 pr-1 py-1 space-y-1">
                <Link
                  href="/onboarding?view=admissions"
                  className={linkClass(pathname === '/onboarding' && currentView === 'admissions')}
                >
                  <span>Admissions Register</span>
                </Link>
                <Link
                  href="/onboarding?view=register&status=All"
                  className={linkClass(pathname === '/onboarding' && currentView === 'register' && (!currentStatus || currentStatus === 'All'))}
                >
                  <span>All Students</span>
                </Link>
                <Link
                  href="/onboarding?view=register&status=new"
                  className={linkClass(pathname === '/onboarding' && currentView === 'register' && currentStatus === 'new')}
                >
                  <span>New Onboarding</span>
                </Link>
                <Link
                  href="/onboarding?view=register&status=incomplete"
                  className={linkClass(pathname === '/onboarding' && currentView === 'register' && (currentStatus === 'incomplete' || currentStatus === 'pending'))}
                >
                  <span>Pending Onboarding</span>
                  {onboardingCounts !== null && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-semibold">
                      {onboardingCounts.pending}
                    </span>
                  )}
                </Link>
                <Link
                  href="/onboarding?view=register&status=in_progress"
                  className={linkClass(pathname === '/onboarding' && currentView === 'register' && currentStatus === 'in_progress')}
                >
                  <span>In Progress</span>
                </Link>
                <Link
                  href="/onboarding?view=register&status=blocked"
                  className={linkClass(pathname === '/onboarding' && currentView === 'register' && currentStatus === 'blocked')}
                >
                  <span>On Hold</span>
                </Link>
                <Link
                  href="/onboarding?view=register&status=overdue"
                  className={linkClass(pathname === '/onboarding' && currentView === 'register' && currentStatus === 'overdue')}
                >
                  <span>Overdue Onboarding</span>
                  {onboardingCounts !== null && (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-semibold">
                      {onboardingCounts.overdue}
                    </span>
                  )}
                </Link>
                <Link
                  href="/onboarding?view=register&status=completed"
                  className={linkClass(pathname === '/onboarding' && currentView === 'register' && currentStatus === 'completed')}
                >
                  <span>Completed Onboarding</span>
                </Link>
                <Link
                  href="/onboarding?view=activities"
                  className={linkClass(pathname === '/onboarding' && currentView === 'activities')}
                >
                  <span>Activity Tracker</span>
                </Link>
              </div>
            )}

            {/* 3. Server Access (Independent Workflow) */}
            <button
              type="button"
              onClick={toggleServerAccess}
              title={collapsed ? 'Server Access' : undefined}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors mt-1 ${
                (pathname === '/onboarding' && (currentView === 'servers' || currentView === 'renewals')) || isActive('/academics/sap-servers')
                  ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <div className="flex items-center space-x-3 min-w-0">
                <Server className="h-4 w-4 text-sky-400 shrink-0" />
                <span className="truncate">Server Access</span>
              </div>
              <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${serverAccessOpen ? 'rotate-180' : ''}`} />
            </button>
            {serverAccessOpen && (
              <div className="pl-7 pr-1 py-1 space-y-1">
                <Link
                  href="/onboarding?view=servers&filter=overview"
                  className={linkClass(pathname === '/onboarding' && currentView === 'servers' && (!currentFilter || currentFilter === 'overview'))}
                >
                  <span>Server Dashboard</span>
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=all_customers"
                  className={linkClass(pathname === '/onboarding' && currentView === 'servers' && currentFilter === 'all_customers')}
                >
                  <span>All Server Customers</span>
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=customers"
                  className={linkClass(pathname === '/onboarding' && currentView === 'servers' && currentFilter === 'customers')}
                >
                  <span>Server-Only Customers</span>
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=training_servers"
                  className={linkClass(pathname === '/onboarding' && currentView === 'servers' && currentFilter === 'training_servers')}
                >
                  <span>Training Student Servers</span>
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=pending"
                  className={linkClass(pathname === '/onboarding' && currentView === 'servers' && currentFilter === 'pending')}
                >
                  <span>Pending Activation</span>
                  {onboardingCounts !== null && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-semibold">
                      {onboardingCounts.pendingServerActivations}
                    </span>
                  )}
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=active"
                  className={linkClass(pathname === '/onboarding' && currentView === 'servers' && currentFilter === 'active')}
                >
                  <span>Active Servers</span>
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=pending_extension"
                  className={linkClass(pathname === '/onboarding' && currentView === 'servers' && currentFilter === 'pending_extension')}
                >
                  <span>Pending Server Extension</span>
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=renewals"
                  className={linkClass(pathname === '/onboarding' && currentView === 'servers' && currentFilter === 'renewals')}
                >
                  <span>Server Renewals</span>
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=expiring_30d"
                  className={linkClass(pathname === '/onboarding' && ((currentView === 'servers' && currentFilter === 'expiring_30d') || (currentView === 'renewals' && currentFilter === 'expiring_30d')))}
                >
                  <span>Upcoming Renewals</span>
                  {onboardingCounts !== null && (
                    <span className="px-1.5 py-0.5 rounded-full bg-sky-500/20 text-sky-300 text-[10px] font-semibold">
                      {onboardingCounts.upcomingServerRenewals}
                    </span>
                  )}
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=expired"
                  className={linkClass(pathname === '/onboarding' && ((currentView === 'servers' && currentFilter === 'expired') || (currentView === 'renewals' && currentFilter === 'expired')))}
                >
                  <span>Expired Servers</span>
                  {onboardingCounts !== null && (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-semibold">
                      {onboardingCounts.expiredServerAccess}
                    </span>
                  )}
                </Link>
                <Link
                  href="/onboarding?view=servers&filter=history"
                  className={linkClass(pathname === '/onboarding' && currentView === 'servers' && currentFilter === 'history')}
                >
                  <span>Renewal History</span>
                </Link>
                <Link
                  href="/academics/sap-servers?status=All"
                  className={linkClass(pathname === '/academics/sap-servers')}
                >
                  <span>SAP Systems Catalog</span>
                </Link>
              </div>
            )}

            {/* 4. Tasks & Reminders */}
            <button
              type="button"
              onClick={() => toggleSection('onboarding_tasks')}
              title={collapsed ? 'Tasks & Reminders' : undefined}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors mt-1 ${
                pathname === '/onboarding' && currentView === 'tasks'
                  ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <div className="flex items-center space-x-3 min-w-0">
                <Bell className="h-4 w-4 text-amber-400 shrink-0" />
                <span className="truncate">Tasks &amp; Reminders</span>
              </div>
              <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${openSection === 'onboarding_tasks' ? 'rotate-180' : ''}`} />
            </button>
            {openSection === 'onboarding_tasks' && (
              <div className="pl-7 pr-1 py-1 space-y-1">
                <Link
                  href="/onboarding?view=tasks&filter=today"
                  className={linkClass(pathname === '/onboarding' && currentView === 'tasks' && (!currentFilter || currentFilter === 'today'))}
                >
                  <span>Today&apos;s Tasks</span>
                </Link>
                <Link
                  href="/onboarding?view=tasks&filter=pending"
                  className={linkClass(pathname === '/onboarding' && currentView === 'tasks' && currentFilter === 'pending')}
                >
                  <span>Pending Tasks</span>
                </Link>
                <Link
                  href="/onboarding?view=tasks&filter=followups"
                  className={linkClass(pathname === '/onboarding' && currentView === 'tasks' && currentFilter === 'followups')}
                >
                  <span>Follow-ups</span>
                </Link>
                <Link
                  href="/onboarding?view=tasks&filter=overdue"
                  className={linkClass(pathname === '/onboarding' && currentView === 'tasks' && currentFilter === 'overdue')}
                >
                  <span>Overdue Tasks</span>
                </Link>
              </div>
            )}

            {/* 5. Reports */}
            <button
              type="button"
              onClick={() => toggleSection('onboarding_reports')}
              title={collapsed ? 'Reports' : undefined}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors mt-1 ${
                pathname === '/onboarding' && (currentView === 'reports' || currentView === 'reconciliation')
                  ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <div className="flex items-center space-x-3 min-w-0">
                <BarChart3 className="h-4 w-4 text-indigo-400 shrink-0" />
                <span className="truncate">Reports</span>
              </div>
              <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${openSection === 'onboarding_reports' ? 'rotate-180' : ''}`} />
            </button>
            {openSection === 'onboarding_reports' && (
              <div className="pl-7 pr-1 py-1 space-y-1">
                <Link
                  href="/onboarding?view=reports&filter=onboarding"
                  className={linkClass(pathname === '/onboarding' && currentView === 'reports' && (!currentFilter || currentFilter === 'onboarding'))}
                >
                  <span>Student Onboarding Report</span>
                </Link>
                <Link
                  href="/onboarding?view=reports&filter=activities"
                  className={linkClass(pathname === '/onboarding' && currentView === 'reports' && currentFilter === 'activities')}
                >
                  <span>Activity-wise Report</span>
                </Link>
                <Link
                  href="/onboarding?view=reports&filter=servers"
                  className={linkClass(pathname === '/onboarding' && currentView === 'reports' && currentFilter === 'servers')}
                >
                  <span>Server Access Report</span>
                </Link>
                <Link
                  href="/onboarding?view=reports&filter=renewals"
                  className={linkClass(pathname === '/onboarding' && currentView === 'reports' && currentFilter === 'renewals')}
                >
                  <span>Server Renewal Report</span>
                </Link>
                <Link
                  href="/onboarding?view=reports&filter=performance"
                  className={linkClass(pathname === '/onboarding' && currentView === 'reports' && currentFilter === 'performance')}
                >
                  <span>Executive Performance Report</span>
                </Link>
                <Link
                  href="/onboarding?view=reconciliation"
                  className={linkClass(pathname === '/onboarding' && currentView === 'reconciliation')}
                >
                  <span>Historical Reconciliation</span>
                </Link>
              </div>
            )}
          </div>
        )}

        {/* CRM Module (Sales, Admin, Super Admin) */}
        {canAccessCrm && (
          <div>
            <button
              onClick={() => toggleSection('crm')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <div className="flex items-center space-x-3">
                <Users className="h-4 w-4 text-emerald-400" />
                <span>CRM & Leads</span>
              </div>
              <ChevronDown className={`h-3 w-3 transition-transform ${openSection === 'crm' ? 'rotate-180' : ''}`} />
            </button>
            {openSection === 'crm' && (
              <div className="pl-9 pr-2 py-1 space-y-1">
                <Link
                  href="/crm/leads"
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/crm/leads') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  All Leads
                </Link>
                <Link
                  href="/crm/followups"
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/crm/followups') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Follow-ups & Demos
                </Link>
              </div>
            )}
          </div>
        )}

        {/* Admissions (Sales, Accountant, Admin, Super Admin) */}
        {(isCounsellor || isAccountant) && (
          <div>
            <button
              onClick={() => toggleSection('admissions')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <div className="flex items-center space-x-3">
                <UserCheck className="h-4 w-4 text-amber-400" />
                <span>Admissions</span>
              </div>
              <ChevronDown className={`h-3 w-3 transition-transform ${openSection === 'admissions' ? 'rotate-180' : ''}`} />
            </button>
            {openSection === 'admissions' && (
              <div className="pl-9 pr-2 py-1 space-y-1">
                <Link
                  href="/admissions"
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/admissions') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Admissions List
                </Link>
                <Link
                  href="/students"
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/students') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Enrolled Students
                </Link>
              </div>
            )}
          </div>
        )}

        {/* Consultant / Placement Mock Interviews & Student Tracking */}
        {(isConsultant || currentRole === 'placement_coordinator') && (
          <div className="space-y-1">
            <Link
              href="/academics/mock-interviews"
              className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
                isActive('/academics/mock-interviews')
                  ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <CheckCircle className="h-4 w-4 text-indigo-400" />
              <span>Module Mock Interviews</span>
            </Link>
            {isConsultant && (
              <Link
                href="/students"
                className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
                  isActive('/students')
                    ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Users className="h-4 w-4 text-amber-400" />
                <span>Enrolled Students</span>
              </Link>
            )}
          </div>
        )}

        {/* Academics (Trainer, Admin, Super Admin) */}
        {isTrainer && (
          <div>
            <button
              onClick={() => toggleSection('academics')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <div className="flex items-center space-x-3">
                <GraduationCap className="h-4 w-4 text-blue-400" />
                <span>Academics & LMS</span>
              </div>
              <ChevronDown className={`h-3 w-3 transition-transform ${openSection === 'academics' ? 'rotate-180' : ''}`} />
            </button>
            {openSection === 'academics' && (
              <div className="pl-9 pr-2 py-1 space-y-1">
                <Link
                  href="/academics/courses"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/academics/courses') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Courses & Modules
                </Link>
                <Link
                  href="/academics/batches"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/academics/batches') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Batches & Transfers
                </Link>
                <Link
                  href="/academics/schedule"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/academics/schedule') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Timetable & Sessions
                </Link>
                <Link
                  href="/academics/attendance"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/academics/attendance') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Mark Attendance
                </Link>
                <Link
                  href="/academics/assignments"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/academics/assignments') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Assignments & Grading
                </Link>
                <Link
                  href="/academics/assessments"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/academics/assessments') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Quizzes & Exams
                </Link>
                <Link
                  href="/academics/mock-interviews"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/academics/mock-interviews') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Module Mock Interviews
                </Link>
                <Link
                  href="/academics/sap-servers"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/academics/sap-servers') ? 'bg-slate-800 text-white font-bold text-amber-300' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  SAP Lab Servers
                </Link>
              </div>
            )}
          </div>
        )}

        {/* SAP Lab Servers shortcut for Support, Onboarding Team, and Accounts Team */}
        {!isTrainer && (isSupport || isOnboarding || isAccountant) && (
          <Link
            href="/academics/sap-servers"
            prefetch={false}
            className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
              isActive('/academics/sap-servers') ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <GraduationCap className="h-4 w-4 text-amber-400" />
            <span>SAP Lab Servers</span>
          </Link>
        )}

        {/* Accounts & Finance (Accountant, Admin, Super Admin, Counsellor) */}
        {canAccessAccountsSection && (
          <div>
            <button
              onClick={() => toggleSection('accounts')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <div className="flex items-center space-x-3">
                <IndianRupee className="h-4 w-4 text-emerald-400" />
                <span>Accounts & Finance</span>
              </div>
              <ChevronDown className={`h-3 w-3 transition-transform ${openSection === 'accounts' ? 'rotate-180' : ''}`} />
            </button>
            {openSection === 'accounts' && (
              <div className="pl-9 pr-2 py-1 space-y-1">
                {/* Fee Approvals: Super Admin, Admin, and Accounts only. Hidden for Counsellors */}
                {canAccessFinancialManagement && (
                  <Link
                    href="/accounts/approvals"
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      isActive('/accounts/approvals') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>Fee Approvals</span>
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/30 font-semibold">
                      Approvals
                    </span>
                  </Link>
                )}

                {/* Student Payment Due Dates: Preserved for Counsellor and Finance staff */}
                <Link
                  href="/accounts/dues"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/accounts/dues') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Student Payment Due Dates
                </Link>

                {/* Student Fee Ledger: Preserved for Counsellor and Finance staff */}
                <Link
                  href="/accounts/fees"
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/accounts/fees') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Student Fee Ledger
                </Link>
                
                {/* Expenses & Vendors: Accounts and Admin only */}
                {canAccessFinancialManagement && (
                  <>
                    <Link
                      href="/accounts/expenses"
                      prefetch={false}
                      className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                        isActive('/accounts/expenses') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Expenses & Approvals
                    </Link>
                    <Link
                      href="/accounts/vendors"
                      prefetch={false}
                      className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                        isActive('/accounts/vendors') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Vendors
                    </Link>
                  </>
                )}

                {/* Financial Analytics: Super Admin, Admin, and Accounts only. Hidden for Counsellors */}
                {canAccessFinancialManagement && (
                  <Link
                    href="/accounts/reports"
                    prefetch={false}
                    className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      isActive('/accounts/reports') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Financial Analytics
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {/* Placement Support (Placement, Admin, Super Admin) */}
        {isPlacement && (
          <div>
            <button
              onClick={() => toggleSection('placement')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <div className="flex items-center space-x-3">
                <Briefcase className="h-4 w-4 text-purple-400" />
                <span>Placement Support</span>
              </div>
              <ChevronDown className={`h-3 w-3 transition-transform ${openSection === 'placement' ? 'rotate-180' : ''}`} />
            </button>
            {(openSection === 'placement' || isActive('/placement')) && (
              <div className="pl-9 pr-2 py-1 space-y-1">
                <Link
                  href="/placement"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    pathname === '/placement' ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Drives & Openings
                </Link>
                <Link
                  href="/placement/enrollments"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/placement/enrollments') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Enrollments & Candidates
                </Link>
              </div>
            )}
          </div>
        )}

        {/* Academic Support Helpdesk (Support, Trainer, Admin, Super Admin) */}
        {isSupport && (
          <Link
            href="/support"
            prefetch={false}
            className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
              isActive('/support') ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <BadgeHelp className="h-4 w-4 text-cyan-400" />
            <div className="flex-1 flex items-center justify-between">
              <span>Academic Support</span>
              <span className="text-[10px] bg-cyan-950 text-cyan-300 px-1.5 py-0.5 rounded border border-cyan-800 font-semibold">Helpdesk</span>
            </div>
          </Link>
        )}

        {/* Certificates */}
        {!isOnboardingOnly && !isStudent && (
          <Link
            href="/certificates"
            prefetch={false}
            className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
              isActive('/certificates') ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <CheckCircle className="h-4 w-4 text-amber-400" />
            <span>Certificates</span>
          </Link>
        )}

        {/* Admin Tools */}
        {isAdmin && (
          <div className="pt-2 border-t border-slate-800 space-y-1">
            <Link
              href="/users"
              prefetch={false}
              className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
                isActive('/users') ? 'bg-slate-800 text-white font-semibold' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Users className="h-4 w-4 text-slate-400" />
              <span>Staff & Roles</span>
            </Link>

            {isSuperAdmin && (
              <Link
                href="/audit-logs"
                prefetch={false}
                className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
                  isActive('/audit-logs') ? 'bg-slate-800 text-white font-semibold' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <ShieldAlert className="h-4 w-4 text-rose-400" />
                <span>Audit Logs</span>
              </Link>
            )}

            <Link
              href="/settings"
              prefetch={false}
              className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
                isActive('/settings') ? 'bg-slate-800 text-white font-semibold' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Settings className="h-4 w-4 text-slate-400" />
              <span>Institute Settings</span>
            </Link>
          </div>
        )}
      </nav>

      {/* User Footer Profile */}
      <div className="p-3 border-t border-slate-800 bg-slate-950/80 flex items-center space-x-3">
        {avatar ? (
          <Image
            width={32}
            height={32}
            src={avatar}
            alt={currentUserName}
            className="h-8 w-8 rounded-full object-cover border border-slate-700"
          />
        ) : (
          <div className="h-8 w-8 rounded-full bg-slate-700 flex items-center justify-center font-bold text-white text-xs border border-slate-600">
            {currentUserName.charAt(0)}
          </div>
        )}
        <div className="overflow-hidden flex-1">
          <p className="text-xs font-semibold text-white truncate">{currentUserName}</p>
          <p className="text-[10px] text-slate-400 capitalize truncate">{getRoleLabel(currentRole)}</p>
        </div>
      </div>
    </aside>
  );
}
