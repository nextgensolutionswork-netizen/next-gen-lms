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
  LogOut,
  Ticket,
  Clock,
} from 'lucide-react';
import { UserRole } from '@/types';
import { hasPermission as rbacHasPermission } from '@/lib/auth/rbac';
import { useAuth } from '@/components/providers/auth-provider';
import { NotificationBell } from '@/components/layout/notification-bell';

interface SidebarProps {
  currentRole: UserRole;
  currentUserName: string;
  avatar?: string;
  className?: string;
  onToggleCollapse?: () => void;
  collapsed?: boolean;
}

const sharedTicketCountInFlight = new Map<string, Promise<number | null>>();
const sharedTicketCountCache = new Map<string, { count: number; fetchedAt: number }>();
const TICKET_COUNT_DEDUP_TTL_MS = 10_000;

export function clearSidebarTicketCountCache(): void {
  sharedTicketCountInFlight.clear();
  sharedTicketCountCache.clear();
}

async function fetchSharedConsultantTicketCount(
  userId: string,
  force = false
): Promise<number | null> {
  const cacheKey = `${userId}:consultant`;
  if (!force) {
    const cached = sharedTicketCountCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < TICKET_COUNT_DEDUP_TTL_MS) {
      return cached.count;
    }
  }

  const inflight = sharedTicketCountInFlight.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const promise = fetch('/api/ticketing?count_only=true', {
    credentials: 'same-origin',
    cache: 'no-store',
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = await res.json();
      const count =
        typeof data?.summary?.open === 'number'
          ? data.summary.open
          : typeof data?.unreadCount === 'number'
          ? data.unreadCount
          : 0;
      sharedTicketCountCache.set(cacheKey, { count, fetchedAt: Date.now() });
      return count;
    })
    .catch(() => null)
    .finally(() => {
      sharedTicketCountInFlight.delete(cacheKey);
    });

  sharedTicketCountInFlight.set(cacheKey, promise);
  return promise;
}

export function Sidebar({
  currentRole,
  currentUserName,
  avatar,
  className = '',
  onToggleCollapse,
  collapsed = false,
}: SidebarProps) {
  const { user, logout, hasPermission: rawHasPermission } = useAuth();
  const hasPermission = React.useCallback(
    (perm: Parameters<typeof rawHasPermission>[0]) =>
      typeof rawHasPermission === 'function'
        ? rawHasPermission(perm)
        : rbacHasPermission({ role: currentRole, is_active: true } as any, perm),
    [rawHasPermission, currentRole]
  );
  const pathname = usePathname();
  const isConsultant = currentRole === 'consultant';
  const getSectionForPath = React.useCallback((currentPath: string): string | null => {
    if (
      isConsultant &&
      (currentPath.startsWith('/students') || currentPath.startsWith('/consultant/placement'))
    ) {
      return 'enrolled_students';
    }
    if (currentPath.startsWith('/crm')) return 'crm';
    if (currentPath.startsWith('/admissions') || currentPath.startsWith('/students')) return 'admissions';
    if (currentPath.startsWith('/finance')) return 'finance';
    if (currentPath.startsWith('/academics') || currentPath.startsWith('/batches') || currentPath.startsWith('/courses')) return 'academics';
    if (currentPath.startsWith('/consultant')) return 'consultant';
    if (currentPath.startsWith('/placement')) return 'placement';
    if (currentPath.startsWith('/staff/leaves') || currentPath.startsWith('/admin/leaves') || currentPath.startsWith('/holidays')) return 'leaves';
    if (currentPath.startsWith('/portal')) return 'portal';
    return null;
  }, [isConsultant]);

  const [openSection, setOpenSection] = React.useState<string | null>(
    () => getSectionForPath(pathname) ?? 'academics'
  );

  const toggleSection = (section: string) => {
    setOpenSection(openSection === section ? null : section);
  };

  React.useEffect(() => {
    const nextSection = getSectionForPath(pathname);
    if (!nextSection) return;
    let active = true;
    queueMicrotask(() => {
      if (active) setOpenSection(nextSection);
    });
    return () => {
      active = false;
    };
  }, [pathname, getSectionForPath]);

  const isActive = (path: string) => pathname === path || pathname.startsWith(`${path}/`);

  // RBAC Menu Filtering
  const isSuperAdmin = currentRole === 'super_admin';
  const isAdmin = isSuperAdmin || currentRole === 'admin';
  const isAccountant = isSuperAdmin || currentRole === 'admin' || currentRole === 'accountant';
  const isCounsellor = currentRole === 'counsellor' || currentRole === 'counsellor_lead';
  const hasPerm = typeof hasPermission === 'function';
  const canAccessCrm = hasPerm ? hasPermission('crm:read') : (isAdmin || isCounsellor);
  const canAccessAccountsSection = (hasPerm ? hasPermission('accounts:read') : false) || isAccountant || isCounsellor;
  const canAccessFinancialManagement = isAccountant;
  const isTrainer = isSuperAdmin || isAdmin || currentRole === 'trainer';
  const isPlacement = hasPerm ? (hasPermission('placements:read') || hasPermission('placement:read')) : (isSuperAdmin || isAdmin || currentRole === 'placement_coordinator');
  const isSupport = isSuperAdmin || isAdmin || currentRole === 'support' || currentRole === 'trainer';
  const isOnboarding = hasPerm ? hasPermission('onboarding:read') : (isSuperAdmin || isAdmin || currentRole === 'onboarding_team');
  const isOnboardingOnly = currentRole === 'onboarding_team';
  const isStudent = currentRole === 'student';
  const [openTicketCount, setOpenTicketCount] = React.useState<number>(0);

  React.useEffect(() => {
    if (!isConsultant || !user?.id) return;
    let active = true;
    const scopeUserId = user.id;

    const loadTicketCount = async (force = false) => {
      const count = await fetchSharedConsultantTicketCount(scopeUserId, force);
      if (active && count !== null) {
        setOpenTicketCount(count);
      }
    };

    void loadTicketCount(false);
    const handleRefresh = () => {
      void loadTicketCount(true);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadTicketCount(false);
      }
    };
    window.addEventListener('ticketing:updated', handleRefresh);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadTicketCount(false);
      }
    }, 60000);

    return () => {
      active = false;
      window.removeEventListener('ticketing:updated', handleRefresh);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearInterval(interval);
    };
  }, [isConsultant, user?.id]);
  const hasDashboardAccess =
    isAdmin ||
    isAccountant ||
    isCounsellor ||
    isConsultant ||
    currentRole === 'trainer' ||
    isOnboardingOnly;

  return (
    <aside className={`w-64 flex-shrink-0 bg-slate-900 text-slate-200 border-r border-slate-800 flex flex-col h-screen sticky top-0 ${className}`}>
      {/* Brand Header */}
      <div
        className={`border-b border-slate-800 flex items-center bg-slate-950/50 ${
          collapsed ? 'px-2 py-3 justify-center gap-1' : 'px-2.5 py-3 justify-between gap-2'
        }`}
      >
        <div className={`flex items-center min-w-0 ${collapsed ? 'justify-center' : 'gap-2 flex-1'}`}>
          <div
            className={`bg-white/95 rounded-lg shadow-sm flex items-center justify-center shrink-0 ${
              collapsed ? 'p-1' : 'px-1.5 py-0.5'
            }`}
          >
            <Image
              src="/images/nextgen-logo.webp"
              alt="Next-Gen ERP Solutions"
              width={100}
              height={48}
              priority
              className={
                collapsed
                  ? 'h-8 w-12 object-contain'
                  : 'h-12 w-[100px] object-contain'
              }
            />
          </div>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <h1 className="font-bold text-[11px] tracking-tight text-white leading-tight whitespace-nowrap">
                NEXT-GEN ERP
              </h1>
              <p className="text-[10px] text-slate-400 font-medium leading-tight mt-0.5">
                LMS & Institute Management
              </p>
            </div>
          )}
        </div>
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors shrink-0"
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

        {/* Main Dashboard (Only for roles with a dashboard view) */}
        {hasDashboardAccess && !isStudent && (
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
          <Link
            href="/onboarding"
            className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
              pathname === '/onboarding'
                ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <UserCheck className="h-4 w-4 text-teal-400" />
            <div className="flex-1 flex items-center justify-between">
              <span>Student Onboarding</span>
              <span className="text-[10px] bg-teal-950 text-teal-300 px-1.5 py-0.5 rounded border border-teal-800 font-semibold">
                Operations
              </span>
            </div>
          </Link>
        )}
        {(isSuperAdmin || isOnboardingOnly) && (
          <Link
            href="/onboarding/checklist-removal"
            className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
              isActive('/onboarding/checklist-removal')
                ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            <span>Checklist Removal</span>
          </Link>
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

        {/* Admissions (Only roles with admissions:read or students:read in Admissions section) */}
        {(hasPermission('admissions:read') || (isAccountant && hasPermission('students:read'))) && (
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
                {hasPermission('admissions:read') && (
                  <Link
                    href="/admissions"
                    className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      isActive('/admissions') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Admissions List
                  </Link>
                )}
                {hasPermission('students:read') && (
                  <Link
                    href="/students"
                    className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      isActive('/students') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Enrolled Students
                  </Link>
                )}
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
              <span>Mock Interviews</span>
            </Link>
            {isConsultant && (
              <>
                <Link
                  href="/ticketing"
                  className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
                    isActive('/ticketing')
                      ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Ticket className="h-4 w-4 text-cyan-400 shrink-0" />
                  <div className="flex-1 flex items-center justify-between min-w-0">
                    <span className="truncate">Ticketing</span>
                    {openTicketCount > 0 && (
                      <span
                        data-testid="sidebar-ticketing-count"
                        className="ml-2 inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-bold bg-rose-500 text-white"
                      >
                        {openTicketCount}
                      </span>
                    )}
                  </div>
                </Link>
                <div>
                  <button
                    type="button"
                    onClick={() => toggleSection('enrolled_students')}
                    aria-expanded={openSection === 'enrolled_students'}
                    aria-controls="enrolled-students-submenu"
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0A6ED1] ${
                      pathname.startsWith('/students') || pathname.startsWith('/consultant/placement')
                        ? 'text-white bg-slate-800/70'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center space-x-3">
                      <Users className="h-4 w-4 text-amber-400" />
                      <span>Enrolled Students</span>
                    </div>
                    <ChevronDown
                      className={`h-3 w-3 transition-transform duration-200 ${
                        openSection === 'enrolled_students' ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {openSection === 'enrolled_students' && (
                    <div id="enrolled-students-submenu" className="pl-9 pr-2 py-1 space-y-1">
                      <Link
                        href="/students"
                        prefetch={false}
                        className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0A6ED1] ${
                          pathname === '/students' ||
                          (pathname.startsWith('/students/') && !pathname.startsWith('/students/personal-training'))
                            ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                            : 'text-slate-400 hover:text-white hover:bg-slate-800'
                        }`}
                      >
                        All Students
                      </Link>
                      <Link
                        href="/students/personal-training"
                        prefetch={false}
                        className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0A6ED1] ${
                          isActive('/students/personal-training')
                            ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                            : 'text-slate-400 hover:text-white hover:bg-slate-800'
                        }`}
                      >
                        Personal Training
                      </Link>
                      <Link
                        href="/consultant/placement"
                        prefetch={false}
                        className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0A6ED1] ${
                          isActive('/consultant/placement')
                            ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                            : 'text-slate-400 hover:text-white hover:bg-slate-800'
                        }`}
                      >
                        Placement
                      </Link>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* CONSULTANT Timesheet Module (Below Enrolled Students) */}
        {(isConsultant || isAdmin) && (
          <div>
            <button
              type="button"
              onClick={() => toggleSection('consultant')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <div className="flex items-center space-x-3">
                <Clock className="h-4 w-4 text-blue-400" />
                <span>CONSULTANT</span>
              </div>
              <ChevronDown className={`h-3 w-3 transition-transform ${openSection === 'consultant' ? 'rotate-180' : ''}`} />
            </button>
            {openSection === 'consultant' && (
              <div className="pl-9 pr-2 py-1 space-y-1">
                {hasPermission('timesheet:read_own') && (
                  <>
                    <Link
                      href="/consultant/timesheet"
                      prefetch={false}
                      className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                        pathname === '/consultant/timesheet'
                          ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      My Timesheet
                    </Link>
                    <Link
                      href="/consultant/timesheet/history"
                      prefetch={false}
                      className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                        isActive('/consultant/timesheet/history')
                          ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      My Activity History
                    </Link>
                    <Link
                      href="/consultant/timesheet/weekly"
                      prefetch={false}
                      className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                        isActive('/consultant/timesheet/weekly')
                          ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      Weekly Summary
                    </Link>
                    <Link
                      href="/consultant/timesheet/monthly"
                      prefetch={false}
                      className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                        isActive('/consultant/timesheet/monthly')
                          ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800'
                      }`}
                    >
                      Monthly Summary
                    </Link>
                  </>
                )}
                {isAdmin && (
                  <Link
                    href="/consultant/team-timesheets"
                    prefetch={false}
                    className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      isActive('/consultant/team-timesheets')
                        ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    Timesheet Approval
                  </Link>
                )}
              </div>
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
                  Mock Interviews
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
                <Link
                  href="/academics/sap-allocations"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/academics/sap-allocations') ? 'bg-slate-800 text-white font-bold text-amber-300' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  SAP Trainee Allocations
                </Link>
              </div>
            )}
          </div>
        )}

        {/* SAP Lab Servers & Allocations shortcuts for Support and Onboarding Team */}
        {!isTrainer && (currentRole === 'support' || isOnboarding) && (
          <>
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
            <Link
              href="/academics/sap-allocations"
              prefetch={false}
              className={`flex items-center space-x-3 px-3 py-2 rounded-lg transition-colors ${
                isActive('/academics/sap-allocations') ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Layers className="h-4 w-4 text-amber-400" />
              <span>SAP Trainee Allocations</span>
            </Link>
          </>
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

                {/* Student Payment Due Dates */}
                {hasPermission('accounts:read') && (
                  <Link
                    href="/accounts/dues"
                    prefetch={false}
                    className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      isActive('/accounts/dues') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Student Payment Due Dates
                  </Link>
                )}

                {/* Student Fee Ledger */}
                {hasPermission('accounts:read') && (
                  <Link
                    href="/accounts/fees"
                    className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      isActive('/accounts/fees') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Student Fee Ledger
                  </Link>
                )}
                
                {/* Expenses & Vendors */}
                {canAccessFinancialManagement && (
                  <>
                    {hasPermission('expenses:read') && (
                      <Link
                        href="/accounts/expenses"
                        prefetch={false}
                        className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                          isActive('/accounts/expenses') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Expenses & Approvals
                      </Link>
                    )}
                    {hasPermission('vendors:read') && (
                      <Link
                        href="/accounts/vendors"
                        prefetch={false}
                        className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                          isActive('/accounts/vendors') ? 'bg-slate-800 text-white font-bold' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        Vendors
                      </Link>
                    )}
                  </>
                )}

                {/* Financial Analytics */}
                {canAccessFinancialManagement && hasPermission('reports:read') && (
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

        {/* Leave Management (All Staff Roles; Hidden from Students) */}
        {!isStudent && (hasPerm ? hasPermission('leaves:read_own') : true) && (
          <div>
            <button
              type="button"
              onClick={() => toggleSection('leaves')}
              className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white transition-colors"
            >
              <div className="flex items-center space-x-3">
                <CalendarDays className="h-4 w-4 text-emerald-400" />
                <span>Leave Management</span>
              </div>
              <ChevronDown className={`h-3 w-3 transition-transform ${openSection === 'leaves' ? 'rotate-180' : ''}`} />
            </button>
            {(openSection === 'leaves' || isActive('/staff/leaves') || isActive('/admin/leaves') || isActive('/holidays')) && (
              <div className="pl-9 pr-2 py-1 space-y-1">
                <Link
                  href="/staff/leaves"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/staff/leaves')
                      ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  My Leaves
                </Link>
                {(isAdmin || (hasPerm && hasPermission('leaves:read_team'))) && (
                  <Link
                    href="/admin/leaves"
                    prefetch={false}
                    className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      pathname === '/admin/leaves'
                        ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    Leave Approvals
                  </Link>
                )}
                <Link
                  href="/holidays"
                  prefetch={false}
                  className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                    isActive('/holidays')
                      ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  Holiday Calendar
                </Link>
                {(isAdmin || (hasPerm && hasPermission('leaves:reports'))) && (
                  <Link
                    href="/admin/leaves/reports"
                    prefetch={false}
                    className={`block px-2.5 py-1.5 rounded-md text-xs transition-colors ${
                      isActive('/admin/leaves/reports')
                        ? 'bg-[#0A6ED1] text-white font-semibold shadow-sm'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800'
                    }`}
                  >
                    Leave Reports
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {/* Admin Tools */}
        {isAdmin && (
          <div className="pt-2 border-t border-slate-800 space-y-1">
            {(hasPermission('users:read') || hasPermission('users:manage')) && (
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
            )}

            {isSuperAdmin && hasPermission('audit:read') && (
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

            {hasPermission('settings:manage') && (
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
            )}
          </div>
        )}
      </nav>

      {/* User Footer Profile + Notifications & Sign Out */}
      <div className="p-3 border-t border-slate-800 bg-slate-950/80 flex items-center gap-2.5">
        {avatar ? (
          <Image
            width={32}
            height={32}
            src={avatar}
            alt={currentUserName}
            className="h-8 w-8 rounded-full object-cover border border-slate-700 shrink-0"
          />
        ) : (
          <div className="h-8 w-8 rounded-full bg-slate-700 flex items-center justify-center font-bold text-white text-xs border border-slate-600 shrink-0">
            {currentUserName.charAt(0)}
          </div>
        )}
        <div className="overflow-hidden flex-1 min-w-0">
          <p className="text-xs font-semibold text-white truncate">{currentUserName}</p>
          <p className="text-[10px] text-slate-400 capitalize truncate">{getRoleLabel(currentRole)}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <NotificationBell placement="sidebar" />
          <button
            type="button"
            onClick={() => logout()}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-950/70 hover:text-rose-400 transition-colors"
            title="Sign Out"
            aria-label="Sign Out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
