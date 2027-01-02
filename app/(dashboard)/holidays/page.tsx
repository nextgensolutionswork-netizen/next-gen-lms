'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  CalendarDays,
  Plus,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Trash2,
  ShieldAlert,
  Lock,
  List,
  LayoutGrid,
  Users,
  CalendarCheck,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Badge } from '@/components/ui/badge';
import {
  AppPageContainer,
  AppPageHeader,
  AppStatCard,
  AppFilterBar,
  AppSelect,
  AppEmptyState,
  APP_UI_TOKENS,
} from '@/components/ui/app-design-system';
import { useAuth } from '@/components/providers/auth-provider';
import { useToast } from '@/components/ui/toast';
import { getKolkataTodayYmd } from '@/lib/utils/kolkata-date';
import { getRoleLabel } from '@/lib/utils/role-labels';
import type { HolidayCategory, HolidayRecord, InstituteBrand } from '@/types';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

interface ApprovedLeaveCalEntry {
  id: string;
  employee_id: string;
  employee_name: string;
  employee_role: string;
  leave_type: string;
  from_date: string;
  to_date: string;
  is_half_day: boolean;
  half_day_session?: 'FIRST_HALF' | 'SECOND_HALF' | null;
  total_days: number;
  institute_id?: string | null;
  is_own?: boolean;
}

const HOLIDAY_CAT_BADGE: Record<HolidayCategory, { label: string; cls: string }> = {
  COMPANY: { label: 'Company Holiday', cls: 'bg-rose-600 text-white hover:bg-rose-700' },
  FESTIVAL: { label: 'Festival Holiday', cls: 'bg-purple-600 text-white hover:bg-purple-700' },
  WEEKLY_OFF: { label: 'Weekly Off', cls: 'bg-slate-600 text-white hover:bg-slate-700' },
};

export default function HolidayCalendarPage() {
  const { user, role } = useAuth();
  const toast = useToast();
  const isStudent = role === 'student';
  const isSuperAdmin = role === 'super_admin';
  const isApprover = role === 'super_admin' || role === 'admin';

  const todayYmd = React.useMemo(() => getKolkataTodayYmd(), []);
  const [year, setYear] = React.useState(() => Number(todayYmd.slice(0, 4)));
  const [month, setMonth] = React.useState(() => Number(todayYmd.slice(5, 7)));
  const [instituteFilter, setInstituteFilter] = React.useState('ALL');
  const [roleFilter, setRoleFilter] = React.useState('ALL');
  const [employeeFilter, setEmployeeFilter] = React.useState('ALL');
  const [viewMode, setViewMode] = React.useState<'calendar' | 'list'>('list');

  const [holidays, setHolidays] = React.useState<HolidayRecord[]>([]);
  const [allYearHolidays, setAllYearHolidays] = React.useState<HolidayRecord[]>([]);
  const [approvedLeaves, setApprovedLeaves] = React.useState<ApprovedLeaveCalEntry[]>([]);
  const [institutes, setInstitutes] = React.useState<InstituteBrand[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  // Super Admin Modals
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingHoliday, setEditingHoliday] = React.useState<HolidayRecord | null>(null);
  const [formName, setFormName] = React.useState('');
  const [formDate, setFormDate] = React.useState('');
  const [formCategory, setFormCategory] = React.useState<HolidayCategory>('COMPANY');
  const [formDescription, setFormDescription] = React.useState('');
  const [formInstituteId, setFormInstituteId] = React.useState('ALL');
  const [impactWarning, setImpactWarning] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [deleteTarget, setDeleteTarget] = React.useState<HolidayRecord | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  // Detail Modals
  const [detailHoliday, setDetailHoliday] = React.useState<HolidayRecord | null>(null);
  const [detailLeave, setDetailLeave] = React.useState<ApprovedLeaveCalEntry | null>(null);

  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEnd = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;

  const loadCalendarData = React.useCallback(async () => {
    if (isStudent) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const hParams = new URLSearchParams({ year: String(year), month: String(month) });
      const yParams = new URLSearchParams({ year: String(year) });
      const lParams = new URLSearchParams();
      if (instituteFilter !== 'ALL') {
        hParams.set('institute_id', instituteFilter);
        yParams.set('institute_id', instituteFilter);
        lParams.set('institute_id', instituteFilter);
      }
      if (isApprover && roleFilter !== 'ALL') lParams.set('role', roleFilter);
      if (isApprover && employeeFilter !== 'ALL') lParams.set('employee_id', employeeFilter);

      const [hRes, yRes, lRes] = await Promise.all([
        fetch(`/api/holidays?${hParams.toString()}`, { credentials: 'same-origin', cache: 'no-store' }),
        fetch(`/api/holidays?${yParams.toString()}`, { credentials: 'same-origin', cache: 'no-store' }),
        fetch(`/api/staff/leaves/calendar?${lParams.toString()}`, { credentials: 'same-origin', cache: 'no-store' }),
      ]);
      const [hJson, yJson, lJson] = await Promise.all([hRes.json(), yRes.json(), lRes.json()]);
      if (!hRes.ok || !hJson.success) {
        throw new Error(hJson.error || 'Failed to load holiday calendar.');
      }
      setHolidays(hJson.holidays || []);
      if (yRes.ok && yJson.success) setAllYearHolidays(yJson.holidays || []);
      if (lRes.ok && lJson.success) setApprovedLeaves(lJson.entries || []);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load calendar data.');
    } finally {
      setLoading(false);
    }
  }, [isStudent, isApprover, year, month, instituteFilter, roleFilter, employeeFilter]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCalendarData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCalendarData]);

  React.useEffect(() => {
    if (isStudent) return;
    fetch('/api/settings/institutes?active_only=true', {
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d.institutes)) setInstitutes(d.institutes);
      })
      .catch(() => {});
  }, [isStudent]);

  // Check holiday leave overlap impact when Super Admin picks a date in modal
  React.useEffect(() => {
    if (!isSuperAdmin || !formOpen || !formDate) {
      const clearTimer = window.setTimeout(() => setImpactWarning(null), 0);
      return () => window.clearTimeout(clearTimer);
    }
    const sp = new URLSearchParams({
      check_impact: 'true',
      holiday_date: formDate,
      institute_id: formInstituteId,
    });
    fetch(`/api/holidays?${sp.toString()}`, { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        setImpactWarning(d?.success ? d.impact?.warning || null : null);
      })
      .catch(() => setImpactWarning(null));
  }, [isSuperAdmin, formOpen, formDate, formInstituteId]);

  const employeeOptions = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const l of approvedLeaves) {
      if (!map.has(l.employee_id)) map.set(l.employee_id, l.employee_name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [approvedLeaves]);

  // Summary KPI calculations (derived from full backend sets, not paginated; distinguish declared holidays from weekly offs)
  const summary = React.useMemo(() => {
    const declaredMonth = holidays.filter((h) => h.category !== 'WEEKLY_OFF' && !h.id.startsWith('weekly-off-'));
    const declaredYear = allYearHolidays.filter((h) => h.category !== 'WEEKLY_OFF' && !h.id.startsWith('weekly-off-'));
    const upcomingHolidays = declaredYear.filter((h) => h.holiday_date >= todayYmd).length;
    const myApprovedLeaves = approvedLeaves.filter((l) => l.employee_id === user?.id || l.is_own);
    const myApprovedDays = myApprovedLeaves.reduce((s, l) => s + l.total_days, 0);
    const myUpcomingLeaves = myApprovedLeaves.filter((l) => l.from_date >= todayYmd).length;
    const staffOnLeaveToday = approvedLeaves.filter(
      (l) => l.from_date <= todayYmd && l.to_date >= todayYmd
    ).length;
    const upcomingStaffLeaves = approvedLeaves.filter((l) => l.from_date > todayYmd).length;

    return {
      holidaysThisMonth: declaredMonth.length,
      upcomingHolidays,
      myApprovedDays,
      myUpcomingLeaves,
      staffOnLeaveToday,
      upcomingStaffLeaves,
    };
  }, [allYearHolidays, holidays, approvedLeaves, todayYmd, user?.id]);

  if (isStudent) {
    return (
      <AppPageContainer>
        <AppEmptyState
          icon={ShieldAlert}
          title="Access Denied"
          description="Students do not have access to the Holiday Calendar."
        />
      </AppPageContainer>
    );
  }

  const handleToday = () => {
    setYear(Number(todayYmd.slice(0, 4)));
    setMonth(Number(todayYmd.slice(5, 7)));
  };

  const handlePrevMonth = () => {
    if (month === 1) {
      setMonth(12);
      setYear((y) => y - 1);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (month === 12) {
      setMonth(1);
      setYear((y) => y + 1);
    } else {
      setMonth((m) => m + 1);
    }
  };

  const openCreateModal = (prefillDate?: string) => {
    if (!isSuperAdmin) return;
    setEditingHoliday(null);
    setFormName('');
    setFormDate(prefillDate || monthStart);
    setFormCategory('COMPANY');
    setFormDescription('');
    setFormInstituteId(instituteFilter !== 'ALL' ? instituteFilter : 'ALL');
    setFormOpen(true);
  };

  const openEditModal = (h: HolidayRecord) => {
    if (!isSuperAdmin) return;
    setEditingHoliday(h);
    setFormName(h.name);
    setFormDate(h.holiday_date);
    setFormCategory(h.category || 'COMPANY');
    setFormDescription(h.description || '');
    setFormInstituteId(h.institute_id || 'ALL');
    setFormOpen(true);
  };

  const handleSaveHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || saving) return;
    setSaving(true);
    try {
      const url = editingHoliday ? `/api/holidays/${editingHoliday.id}` : '/api/holidays';
      const method = editingHoliday ? 'PATCH' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          name: formName,
          holiday_date: formDate,
          category: formCategory,
          description: formDescription || null,
          institute_id: formInstituteId === 'ALL' ? null : formInstituteId,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save holiday.');
      }
      toast.success(editingHoliday ? 'Holiday updated.' : 'Holiday added.');
      if (json.impact?.warning) {
        toast.info(json.impact.warning);
      }
      setFormOpen(false);
      loadCalendarData();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to save holiday.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!isSuperAdmin || !deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/holidays/${deleteTarget.id}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to delete holiday.');
      }
      toast.success('Holiday deleted.');
      setDeleteTarget(null);
      loadCalendarData();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to delete holiday.');
    } finally {
      setDeleting(false);
    }
  };

  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const holidaysByDate = new Map<string, HolidayRecord[]>();
  for (const h of holidays) {
    const arr = holidaysByDate.get(h.holiday_date) || [];
    arr.push(h);
    holidaysByDate.set(h.holiday_date, arr);
  }

  // Expand multi-day approved leaves across visible month dates
  const leavesByDate = new Map<string, ApprovedLeaveCalEntry[]>();
  for (const l of approvedLeaves) {
    if (l.to_date < monthStart || l.from_date > monthEnd) continue;
    const effStart = l.from_date > monthStart ? l.from_date : monthStart;
    const effEnd = l.to_date < monthEnd ? l.to_date : monthEnd;
    const [sy, sm, sd] = effStart.split('-').map(Number);
    const [ey, em, ed] = effEnd.split('-').map(Number);
    for (let t = Date.UTC(sy, sm - 1, sd); t <= Date.UTC(ey, em - 1, ed); t += 86400000) {
      const ymd = new Date(t).toISOString().slice(0, 10);
      const arr = leavesByDate.get(ymd) || [];
      arr.push(l);
      leavesByDate.set(ymd, arr);
    }
  }

  return (
    <AppPageContainer>
      <AppPageHeader
        title="Holiday & Leave Calendar"
        description={
          isSuperAdmin
            ? 'Manage institutional holidays and view confirmed staff leave availability.'
            : 'View institutional holidays and approved leave availability.'
        }
        icon={CalendarDays}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {!isSuperAdmin && (
              <Badge variant="outline" className="text-slate-600 border-slate-300 bg-white gap-1">
                <Lock className="h-3 w-3" />
                Read-Only Holidays
              </Badge>
            )}
            <Link href="/staff/leaves">
              <Button type="button" variant="outline" size="sm">
                My Leaves
                <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
              </Button>
            </Link>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 ${
                  viewMode === 'calendar'
                    ? 'bg-[#0A6ED1] text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Month
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1 ${
                  viewMode === 'list'
                    ? 'bg-[#0A6ED1] text-white'
                    : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                List
              </button>
            </div>
            {isSuperAdmin && (
              <Button
                type="button"
                size="sm"
                onClick={() => openCreateModal()}
                className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
              >
                <Plus className="h-4 w-4 mr-1.5" />
                Add Holiday
              </Button>
            )}
          </div>
        }
      />

      {/* Dashboard Summary Cards */}
      <div className={`grid grid-cols-2 sm:grid-cols-3 ${isApprover ? 'lg:grid-cols-6' : 'lg:grid-cols-4'} gap-3`}>
        <AppStatCard label="Holidays This Month" value={summary.holidaysThisMonth} accent="rose" icon={CalendarDays} />
        <AppStatCard label="Upcoming Holidays" value={summary.upcomingHolidays} accent="indigo" icon={CalendarDays} />
        <AppStatCard label="My Approved Leave Days" value={summary.myApprovedDays} accent="blue" icon={CalendarCheck} />
        <AppStatCard label="My Upcoming Leaves" value={summary.myUpcomingLeaves} accent="sap" icon={CalendarCheck} />
        {isApprover && (
          <>
            <AppStatCard label="Staff on Leave Today" value={summary.staffOnLeaveToday} accent="emerald" icon={Users} />
            <AppStatCard label="Upcoming Staff Leaves" value={summary.upcomingStaffLeaves} accent="amber" icon={Users} />
          </>
        )}
      </div>

      {/* Filters & Month Navigation */}
      <AppFilterBar>
        <div className="flex items-center gap-1.5">
          <Button type="button" variant="outline" size="sm" onClick={handlePrevMonth} aria-label="Previous month">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <AppSelect
            value={String(month)}
            onChange={(e) => setMonth(Number(e.target.value))}
            aria-label="Select month"
          >
            {MONTH_NAMES.map((mName, idx) => (
              <option key={mName} value={idx + 1}>
                {mName}
              </option>
            ))}
          </AppSelect>
          <AppSelect
            value={String(year)}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label="Select year"
          >
            {[year - 2, year - 1, year, year + 1, year + 2].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </AppSelect>
          <Button type="button" variant="outline" size="sm" onClick={handleNextMonth} aria-label="Next month">
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={handleToday}>
            Today
          </Button>
        </div>

        <AppSelect
          value={instituteFilter}
          onChange={(e) => setInstituteFilter(e.target.value)}
          aria-label="Filter by institute"
        >
          <option value="ALL">All Institutes</option>
          {institutes.map((inst) => (
            <option key={inst.id} value={inst.id}>
              {inst.name}
            </option>
          ))}
        </AppSelect>

        {isApprover && (
          <>
            <AppSelect
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              aria-label="Filter by role"
            >
              <option value="ALL">All Roles</option>
              <option value="trainer">Trainer</option>
              <option value="consultant">Consultant</option>
              <option value="counsellor">Counsellor</option>
              <option value="accountant">Accountant</option>
              <option value="support">Support</option>
              <option value="onboarding_team">Onboarding Team</option>
              <option value="placement_coordinator">Placement</option>
              <option value="admin">Admin</option>
            </AppSelect>
            <AppSelect
              value={employeeFilter}
              onChange={(e) => setEmployeeFilter(e.target.value)}
              aria-label="Filter by employee"
            >
              <option value="ALL">All Staff</option>
              {employeeOptions.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </AppSelect>
          </>
        )}
      </AppFilterBar>

      {/* Calendar Legend */}
      <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 rounded-xl px-4 py-2.5">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-600" />
          Company Holiday
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-purple-600" />
          Festival Holiday
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-600" />
          Weekly Off
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#0A6ED1]" />
          My Approved Leave
        </span>
        {isApprover && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
            Staff Approved Leave
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full ring-2 ring-[#0A6ED1] bg-blue-50" />
          Current Date
        </span>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <Card className="border-slate-200 bg-white">
          <CardContent className="p-8 text-center text-sm text-slate-500">
            Loading Holiday &amp; Leave Calendar...
          </CardContent>
        </Card>
      ) : viewMode === 'calendar' ? (
        <Card className="border-slate-200 bg-white shadow-sm">
          <CardHeader className="border-b border-slate-100 pb-3 flex flex-row items-center justify-between">
            <CardTitle className="text-base font-bold text-slate-900">
              {MONTH_NAMES[month - 1]} {year}
            </CardTitle>
            <span className="text-xs text-slate-500">
              {holidays.length} holiday(s) • {leavesByDate.size} day(s) with approved leave
            </span>
          </CardHeader>
          <CardContent className="p-4">
            <div className="grid grid-cols-7 gap-2 text-center text-xs font-semibold text-slate-500 mb-2">
              <span>Sun</span>
              <span>Mon</span>
              <span>Tue</span>
              <span>Wed</span>
              <span>Thu</span>
              <span>Fri</span>
              <span>Sat</span>
            </div>
            <div className="grid grid-cols-7 gap-2">
              {Array.from({ length: firstWeekday }).map((_, idx) => (
                <div key={`empty-${idx}`} className="min-h-[96px] rounded-lg bg-slate-50/50" />
              ))}
              {Array.from({ length: daysInMonth }).map((_, idx) => {
                const day = idx + 1;
                const ymd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const dayHolidays = holidaysByDate.get(ymd) || [];
                const dayLeaves = leavesByDate.get(ymd) || [];
                const isToday = ymd === todayYmd;
                const isSunday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 0;
                const hasDeclaredHoliday = dayHolidays.some((h) => h.category !== 'WEEKLY_OFF');

                return (
                  <div
                    key={ymd}
                    className={`min-h-[96px] rounded-lg border p-2 flex flex-col justify-between transition-colors ${
                      isToday
                        ? 'border-[#0A6ED1] bg-blue-50/40 ring-1 ring-[#0A6ED1]/40'
                        : hasDeclaredHoliday
                        ? 'border-rose-200 bg-rose-50/30'
                        : isSunday
                        ? 'border-slate-200 bg-slate-100/80'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`text-xs font-bold ${
                          isToday ? 'text-[#0A6ED1]' : 'text-slate-700'
                        }`}
                      >
                        {day}
                      </span>
                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => openCreateModal(ymd)}
                          className="text-slate-400 hover:text-[#0A6ED1] text-[11px]"
                          title={`Add holiday on ${ymd}`}
                        >
                          +
                        </button>
                      )}
                    </div>
                    <div className="space-y-1 mt-1">
                      {dayHolidays.map((h) => {
                        const cat = h.category || 'COMPANY';
                        const badge = HOLIDAY_CAT_BADGE[cat] || HOLIDAY_CAT_BADGE.COMPANY;
                        return (
                          <button
                            key={h.id}
                            type="button"
                            onClick={() => setDetailHoliday(h)}
                            className={`w-full text-left px-1.5 py-0.5 rounded text-[10px] font-semibold truncate ${badge.cls}`}
                            title={h.name}
                          >
                            {h.name}
                          </button>
                        );
                      })}
                      {dayLeaves.map((l) => {
                        const isOwn = l.employee_id === user?.id || l.is_own;
                        const sessionLabel = l.is_half_day
                          ? l.half_day_session === 'FIRST_HALF'
                            ? ' (1st Half)'
                            : ' (2nd Half)'
                          : '';
                        return (
                          <button
                            key={`${l.id}-${ymd}`}
                            type="button"
                            onClick={() => setDetailLeave(l)}
                            className={`w-full text-left px-1.5 py-0.5 rounded text-[10px] font-semibold truncate text-white ${
                              isOwn
                                ? 'bg-[#0A6ED1] hover:bg-[#0859ab]'
                                : 'bg-emerald-600 hover:bg-emerald-700'
                            }`}
                            title={`${l.employee_name} — ${l.leave_type}${sessionLabel}`}
                          >
                            {isOwn ? `My Leave${sessionLabel}` : `${l.employee_name}${sessionLabel}`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Upcoming Holidays List */}
          <Card className="border-slate-200 bg-white shadow-sm overflow-hidden">
            <CardHeader className="border-b border-slate-100">
              <CardTitle className="text-base font-bold">
                Holidays ({MONTH_NAMES[month - 1]} {year})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {holidays.length === 0 ? (
                <AppEmptyState
                  title="No holidays for this month"
                  description={`No holidays scheduled for ${MONTH_NAMES[month - 1]} ${year}.`}
                />
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className={APP_UI_TOKENS.tableHeaderRow}>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Holiday</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Institute</th>
                      {isSuperAdmin && <th className="px-4 py-3 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                    {holidays.map((h) => (
                      <tr key={h.id} className={APP_UI_TOKENS.tableRow}>
                        <td className="px-4 py-3 font-semibold whitespace-nowrap">{h.holiday_date}</td>
                        <td className="px-4 py-3 font-bold text-slate-900">{h.name}</td>
                        <td className="px-4 py-3">
                          {HOLIDAY_CAT_BADGE[h.category || 'COMPANY']?.label || 'Company Holiday'}
                        </td>
                        <td className="px-4 py-3">{h.institute_name || 'All Institutes'}</td>
                        {isSuperAdmin && (
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {!h.id.startsWith('weekly-off-') ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(h)}
                                  title="Edit Holiday"
                                  className="p-1.5 rounded hover:bg-blue-50 text-[#0A6ED1]"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(h)}
                                  title="Delete Holiday"
                                  className="p-1.5 rounded hover:bg-rose-50 text-rose-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">System Weekly Off</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          {/* Approved Leaves List */}
          <Card className="border-slate-200 bg-white shadow-sm overflow-hidden">
            <CardHeader className="border-b border-slate-100">
              <CardTitle className="text-base font-bold">
                {isApprover ? 'Approved Staff Leaves' : 'My Approved Leaves'}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {approvedLeaves.length === 0 ? (
                <AppEmptyState
                  title="No approved leaves"
                  description="Confirmed approved leave applications will appear here."
                />
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className={APP_UI_TOKENS.tableHeaderRow}>
                      <th className="px-4 py-3">Employee</th>
                      <th className="px-4 py-3">Dates</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Days</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                    {approvedLeaves.map((l) => (
                      <tr key={l.id} className={APP_UI_TOKENS.tableRow}>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {l.employee_name}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {l.from_date} → {l.to_date}
                        </td>
                        <td className="px-4 py-3">{l.leave_type}</td>
                        <td className="px-4 py-3 font-semibold">{l.total_days}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Holiday Details Modal */}
      {detailHoliday && (
        <Modal
          isOpen={Boolean(detailHoliday)}
          onClose={() => setDetailHoliday(null)}
          title={detailHoliday.name}
        >
          <div className="space-y-3 text-sm text-slate-700">
            <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-lg">
              <div>
                <span className="text-slate-500 block">Date</span>
                <strong className="text-slate-900">{detailHoliday.holiday_date}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">Category</span>
                <strong className="text-slate-900">
                  {HOLIDAY_CAT_BADGE[detailHoliday.category || 'COMPANY']?.label || 'Company Holiday'}
                </strong>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500 block">Applicable Institute</span>
                <strong className="text-slate-900">
                  {detailHoliday.institute_name || 'All Institutes'}
                </strong>
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-500 mb-1">Description</p>
              <p className="text-sm text-slate-800">{detailHoliday.description || '—'}</p>
            </div>
            {isSuperAdmin && !detailHoliday.id.startsWith('weekly-off-') && (
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const target = detailHoliday;
                    setDetailHoliday(null);
                    openEditModal(target);
                  }}
                >
                  <Edit3 className="h-3.5 w-3.5 mr-1.5" />
                  Edit
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="bg-rose-600 hover:bg-rose-700 text-white"
                  onClick={() => {
                    const target = detailHoliday;
                    setDetailHoliday(null);
                    setDeleteTarget(target);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5 mr-1.5" />
                  Delete
                </Button>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Approved Leave Calendar Event Details Modal */}
      {detailLeave && (
        <Modal
          isOpen={Boolean(detailLeave)}
          onClose={() => setDetailLeave(null)}
          title="Approved Leave Details"
        >
          <div className="space-y-3 text-sm text-slate-700">
            <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-lg">
              <div>
                <span className="text-slate-500 block">Employee</span>
                <strong className="text-slate-900">{detailLeave.employee_name}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">Role</span>
                <strong className="text-slate-900">{getRoleLabel(detailLeave.employee_role)}</strong>
              </div>
              <div>
                <span className="text-slate-500 block">Dates</span>
                <strong className="text-slate-900">
                  {detailLeave.from_date} to {detailLeave.to_date}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Duration</span>
                <strong className="text-slate-900">
                  {detailLeave.total_days} day(s)
                  {detailLeave.is_half_day && detailLeave.half_day_session
                    ? ` (${detailLeave.half_day_session === 'FIRST_HALF' ? 'First Half' : 'Second Half'})`
                    : ''}
                </strong>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              {isApprover && (
                <Link href="/admin/leaves">
                  <Button type="button" size="sm" variant="outline">
                    Open Leave Approvals
                  </Button>
                </Link>
              )}
              <Button type="button" size="sm" onClick={() => setDetailLeave(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* Super Admin Add / Edit Holiday Modal */}
      {isSuperAdmin && formOpen && (
        <Modal
          isOpen={formOpen}
          onClose={() => setFormOpen(false)}
          title={editingHoliday ? 'Edit Holiday' : 'Add Holiday'}
        >
          <form onSubmit={handleSaveHoliday} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Holiday Name <span className="text-rose-500">*</span>
              </label>
              <Input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g. Republic Day"
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Holiday Date <span className="text-rose-500">*</span>
                </label>
                <Input
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Category
                </label>
                <select
                  value={formCategory}
                  onChange={(e) => setFormCategory(e.target.value as HolidayCategory)}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"
                >
                  <option value="COMPANY">Company Holiday</option>
                  <option value="FESTIVAL">Festival Holiday</option>
                  <option value="WEEKLY_OFF">Weekly Off</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Institute
              </label>
              <select
                value={formInstituteId}
                onChange={(e) => setFormInstituteId(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"
              >
                <option value="ALL">All Institutes</option>
                {institutes.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                  </option>
                ))}
              </select>
            </div>
            {impactWarning && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{impactWarning}</span>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Description (Optional)
              </label>
              <textarea
                rows={3}
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Optional details about this holiday..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="bg-[#0A6ED1] hover:bg-[#0859ab] text-white"
              >
                {saving ? 'Saving...' : editingHoliday ? 'Save Changes' : 'Add Holiday'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Super Admin Delete Confirmation Modal */}
      {isSuperAdmin && deleteTarget && (
        <Modal
          isOpen={Boolean(deleteTarget)}
          onClose={() => setDeleteTarget(null)}
          title="Confirm Delete Holiday"
        >
          <div className="space-y-4 text-sm text-slate-700">
            <p>
              Are you sure you want to delete <strong>{deleteTarget.name}</strong> (
              {deleteTarget.holiday_date})?
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="bg-rose-600 hover:bg-rose-700 text-white"
                onClick={handleConfirmDelete}
                disabled={deleting}
              >
                {deleting ? 'Deleting...' : 'Delete Holiday'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </AppPageContainer>
  );
}
