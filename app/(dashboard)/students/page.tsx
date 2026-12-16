'use client';
import Image from 'next/image';

import * as React from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Users,
  Search,
  Download,
  GraduationCap,
  Calendar,
  CreditCard,
  CheckCircle,
  ExternalLink,
  Phone,
  Mail,
  Upload,
  ShieldAlert,
  ChevronLeft,
  ChevronRight,
  Filter,
  RotateCcw,
  User,
  Trash2,
} from 'lucide-react';
import { SuperAdminDeleteModal, type DeleteTargetRecord } from '@/components/ui/super-admin-delete-modal';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton, TableSkeleton, ActionButtonsSkeleton } from '@/components/ui/skeleton';
import { AppErrorState } from '@/components/ui/app-design-system';
import { Pagination } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
const BulkImportModal = dynamic(
  () => import('@/components/bulk-import-modal').then((m) => m.BulkImportModal),
  { ssr: false }
);
import { store } from '@/lib/services/data-store';
import { Student } from '@/types';
import { formatINR, formatDate, exportToCSV } from '@/lib/utils/formatters';
import { getCanonicalPhoneDigits } from '@/lib/utils/phone-validation';
import { useAuth } from '@/components/providers/auth-provider';
import { useRecordLoad } from '@/lib/hooks/use-record-load';
import { InstituteFilterDropdown, matchesInstituteFilter } from '@/components/ui/institute-filter-dropdown';
import {
  getStudents,
  getStudentsPaginated,
  StudentDirectorySummary,
  StudentPaginationMeta,
} from '@/lib/services/student-service';

export default function StudentsListPage() {
  const { user, role, hasPermission, isLoading: authLoading } = useAuth();
  const [deleteTargets, setDeleteTargets] = React.useState<DeleteTargetRecord[]>([]);
  const canAccessStudents =
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'accountant' ||
    role === 'trainer' ||
    role === 'placement_coordinator' ||
    role === 'support' ||
    role === 'onboarding_team' ||
    role === 'counsellor_lead' ||
    role === 'counsellor' ||
    hasPermission('students:read');

  const isConsultant = role === 'consultant';
  const canExport = role === 'super_admin' || role === 'admin' || role === 'consultant' || hasPermission('students:export');
  const canImport = role === 'super_admin' || role === 'admin' || hasPermission('students:write');

  const [search, setSearch] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const [courseFilter, setCourseFilter] = React.useState('All');
  const [statusFilter, setStatusFilter] = React.useState('All');
  const [instituteFilter, setInstituteFilter] = React.useState('All');
  const [batchFilter, setBatchFilter] = React.useState('All');
  const [isImportModalOpen, setIsImportModalOpen] = React.useState(false);

  // Pagination State (default 25 records per page)
  const { page: currentPage, pageSize, setPage: setCurrentPage, setPageSize, resetPage } = usePagination({ defaultPageSize: 25 });
  const [paginationMeta, setPaginationMeta] = React.useState<StudentPaginationMeta>({
    page: 1,
    pageSize: 25,
    totalItems: 0,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false,
  });
  const [directorySummary, setDirectorySummary] = React.useState<StudentDirectorySummary | null>(null);

  const loadStudents = React.useCallback(
    async (signal: AbortSignal) => {
      const res = await getStudentsPaginated(
        {
          course_id: courseFilter,
          batch_id: batchFilter,
          status: statusFilter,
          institute_id: instituteFilter,
          search: debouncedSearch,
        },
        { page: currentPage, pageSize, includeSummary: true },
        signal
      );
      if (!signal.aborted) {
        setPaginationMeta(res.pagination);
        if (res.summary) setDirectorySummary(res.summary);
      }
      return res.students;
    },
    [courseFilter, batchFilter, statusFilter, instituteFilter, debouncedSearch, currentPage, pageSize]
  );
  const { data, status: loadStatus, error: loadError, reload } = useRecordLoad<Student[]>(
    !authLoading && user?.id && canAccessStudents ? user.id : null,
    loadStudents
  );
  const allStudents = React.useMemo(() => data || [], [data]);
  const isInitialLoading = loadStatus === 'loading' && !data;
  const isRefreshing = loadStatus === 'loading' && Boolean(data);

  const refreshList = () => {
    void reload();
  };

  const filteredStudents = allStudents;

  // Reset page to 1 when filters change
  const isFirstFilterRun = React.useRef(true);
  React.useEffect(() => {
    if (isFirstFilterRun.current) {
      isFirstFilterRun.current = false;
      return;
    }
    resetPage();
  }, [debouncedSearch, courseFilter, batchFilter, statusFilter, instituteFilter, resetPage]);

  // Pagination computations (driven by server metadata)
  const paged = React.useMemo(
    () => ({
      items: filteredStudents,
      page: paginationMeta.page,
      pageSize: paginationMeta.pageSize,
      totalItems: paginationMeta.totalItems,
      totalPages: paginationMeta.totalPages,
    }),
    [filteredStudents, paginationMeta]
  );
  const paginatedStudents = paged.items;

  // Available batches for current course filter
  const availableBatches = React.useMemo(() => {
    if (courseFilter === 'All') return store.batches || [];
    return (store.batches || []).filter((b) => b.course_id === courseFilter);
  }, [courseFilter]);

  // Export full filtered dataset (not just the current page)
  const handleExportCSV = async () => {
    if (!canExport) {
      alert('Access Denied: You do not have permission to export student records.');
      return;
    }

    let exportRows = filteredStudents;
    try {
      const params = new URLSearchParams({ export: 'true' });
      if (courseFilter !== 'All') params.set('course_id', courseFilter);
      if (batchFilter !== 'All') params.set('batch_id', batchFilter);
      if (statusFilter !== 'All') params.set('status', statusFilter);
      if (instituteFilter !== 'All') params.set('institute_id', instituteFilter);
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
      const res = await fetch(`/api/students?${params.toString()}`, { cache: 'no-store', credentials: 'same-origin' });
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.students)) {
        exportRows = json.students;
      }
    } catch {
      // Fall back to currently loaded students on transient failure
    }

    if (exportRows.length === 0) {
      alert('No students match the current filters to export.');
      return;
    }

    const exportData = exportRows.map((s) =>
      isConsultant
        ? {
          'Student Unique ID': s.student_unique_id || s.student_code || 'N/A',
          'Student Code': s.student_code,
          'Full Name': s.full_name,
          'Email': s.email,
          'Phone': s.phone || 'N/A',
          'Course': s.course_name || 'N/A',
          'DOJ': s.joining_date ? formatDate(s.joining_date) : '—',
          'Sales Person': s.counsellor_name || 'N/A',
          'Status': (s as any).consultant_student_status || s.status || 'Active',
        }
        : {
          'Student Unique ID': s.student_unique_id || s.student_code || 'N/A',
          'Student Code': s.student_code,
          'Full Name': s.full_name,
          'Email': s.email,
          'Phone': s.phone || 'N/A',
          'Alternate Phone': s.alternate_phone || 'N/A',
          'Course': s.course_name || 'N/A',
          'Batch': s.batch_name || 'N/A',
          'Joining Date': formatDate(s.joining_date),
          'Status': (s as any).consultant_student_status || s.status,
          'Attendance %': `${s.attendance_percentage || 0}%`,
          'Course Progress %': `${s.course_progress || 0}%`,
          'Total Fee (INR)': s.total_fee,
          'Paid Amount (INR)': s.paid_amount,
          'Outstanding (INR)': s.outstanding_amount,
          'Placement Status': s.placement_status,
        }
    );

    exportToCSV(`sap_enrolled_students_${new Date().toISOString().slice(0, 10)}`, exportData);
  };

  if (!authLoading && !user) {
    return (
      <AppErrorState
        title="Authentication Required"
        message="Please sign in to view the student directory."
      />
    );
  }
  if (canAccessStudents && loadStatus === 'error' && !data) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Student Directory</h1>
        </div>
        <AppErrorState
          title="Unable to load student directory"
          message={loadError || 'Unable to retrieve student records.'}
          onRetry={() => void reload()}
        />
      </div>
    );
  }
  if (!canAccessStudents) {
    return (
      <div className="max-w-md mx-auto my-16 text-center space-y-4">
        <div className="h-12 w-12 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Access Restricted</h2>
        <p className="text-xs text-slate-500">
          You do not have authorization to view the central student directory. This area is restricted to Institute Staff and Faculty.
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

  const isFiltering = search.trim() !== '' || courseFilter !== 'All' || statusFilter !== 'All' || batchFilter !== 'All';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Student Directory</h1>
          {isInitialLoading ? (
            <Skeleton className="h-5 w-24 rounded-full" aria-hidden="true" />
          ) : (
            <Badge variant="outline" className="text-xs font-semibold bg-blue-50 text-blue-700 border-blue-200">
              {paged.totalItems} Students
            </Badge>
          )}
          {isRefreshing && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-2.5 py-0.5"
            >
              <RotateCcw className="h-3 w-3 animate-spin motion-reduce:animate-none" />
              <span>Refreshing...</span>
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 max-w-full">
          {isInitialLoading ? (
            <ActionButtonsSkeleton count={4} />
          ) : (
            <>
              {canImport && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsImportModalOpen(true)}
                  className="text-xs flex items-center space-x-1.5 border-blue-200 text-blue-700 hover:bg-blue-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Bulk Import</span>
                </Button>
              )}
              {canExport && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleExportCSV}
                  className="text-xs flex items-center space-x-1"
                  title={`Export all ${paged.totalItems} filtered students to CSV`}
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV ({paged.totalItems})</span>
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={refreshList}
                disabled={loadStatus === 'loading'}
                className="text-xs flex items-center space-x-1 text-slate-700 hover:text-slate-900"
                title="Refresh student directory from authoritative records"
              >
                <RotateCcw className={`h-3.5 w-3.5 ${loadStatus === 'loading' ? 'animate-spin motion-reduce:animate-none' : ''}`} />
                <span>{isRefreshing ? 'Refreshing' : 'Refresh'}</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      {isInitialLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} className="p-3.5 animate-pulse space-y-2">
              <div className="h-3 w-24 bg-slate-200 rounded" />
              <div className="h-6 w-12 bg-slate-200 rounded" />
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="p-3.5 border-l-4 border-l-[#0A6ED1] shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Total Students</p>
            <p className="text-xl font-bold text-slate-900 mt-0.5">{directorySummary?.totalStudents ?? paged.totalItems}</p>
          </Card>
          <Card className="p-3.5 border-l-4 border-l-emerald-500 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Active Learners</p>
            <p className="text-xl font-bold text-emerald-700 mt-0.5">
              {directorySummary?.activeLearners ??
                allStudents.filter((s) => ((s as any).consultant_student_status || s.status || 'Active') === 'Active').length}
            </p>
          </Card>
          {isConsultant ? (
            <>
              <Card className="p-3.5 border-l-4 border-l-rose-500 shadow-xs">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Inactive</p>
                <p className="text-xl font-bold text-rose-700 mt-0.5">
                  {directorySummary?.inactiveLearners ??
                    allStudents.filter((s) => ((s as any).consultant_student_status || s.status || 'Active') === 'Inactive').length}
                </p>
              </Card>
              <Card className="p-3.5 border-l-4 border-l-blue-500 shadow-xs">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Completed</p>
                <p className="text-xl font-bold text-blue-700 mt-0.5">
                  {directorySummary?.completedLearners ??
                    allStudents.filter((s) => ((s as any).consultant_student_status || s.status || 'Active') === 'Completed').length}
                </p>
              </Card>
            </>
          ) : (
            <>
              <Card className="p-3.5 border-l-4 border-l-blue-500 shadow-xs">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Completed</p>
                <p className="text-xl font-bold text-blue-700 mt-0.5">
                  {directorySummary?.completedLearners ??
                    allStudents.filter((s) => ((s as any).consultant_student_status || s.status || 'Active') === 'Completed').length}
                </p>
              </Card>
              <Card className="p-3.5 border-l-4 border-l-amber-500 shadow-xs">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Fee Due Accounts</p>
                <p className="text-xl font-bold text-amber-700 mt-0.5">
                  {directorySummary?.feeDueAccounts ?? allStudents.filter((s) => (s.outstanding_amount || 0) > 0).length}
                </p>
              </Card>
            </>
          )}
        </div>
      )}

      {/* Filter and Search Bar */}
      <Card className="p-3">
        {isInitialLoading ? (
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between animate-pulse">
            <div className="h-8 w-full sm:w-80 bg-slate-200 rounded-lg" />
            <div className="flex gap-2">
              <div className="h-8 w-32 bg-slate-200 rounded-lg" />
              <div className="h-8 w-32 bg-slate-200 rounded-lg" />
              <div className="h-8 w-28 bg-slate-200 rounded-lg" />
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search by student name, code, email, phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              {!isConsultant && (
                <>
                  <InstituteFilterDropdown value={instituteFilter} onChange={setInstituteFilter} />
                  {/* Course Filter */}
                  <div>
                    <select
                      value={courseFilter}
                      onChange={(e) => {
                        setCourseFilter(e.target.value);
                        setBatchFilter('All');
                      }}
                      className="text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-700 font-medium"
                    >
                      <option value="All">All Courses</option>
                      {(store.courses || []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.course_name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Batch Filter */}
                  <div>
                    <select
                      value={batchFilter}
                      onChange={(e) => setBatchFilter(e.target.value)}
                      className="text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-700 font-medium"
                    >
                      <option value="All">All Batches</option>
                      {availableBatches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.batch_name}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {/* Status Filter */}
              <div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-700 font-medium"
                >
                  <option value="All">All Statuses</option>
                  {isConsultant ? (
                    <>
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive</option>
                      <option value="Removed">Removed</option>
                      <option value="Reassigned">Reassigned</option>
                      <option value="Completed">Completed</option>
                      <option value="Moved to Placements">Moved to Placements</option>
                      <option value="Placed">Placed</option>
                    </>
                  ) : (
                    <>
                      <option value="Active">Active</option>
                      <option value="Completed">Completed</option>
                      <option value="On Hold">On Hold</option>
                      <option value="Suspended">Suspended</option>
                    </>
                  )}
                </select>
              </div>

              {/* Reset Filters Button */}
              {isFiltering && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setCourseFilter('All');
                    setBatchFilter('All');
                    setStatusFilter('All');
                  }}
                  className="text-xs h-8 px-2 text-slate-500 hover:text-slate-800"
                  title="Reset all filters"
                >
                  <RotateCcw className="h-3 w-3 mr-1" />
                  <span>Reset</span>
                </Button>
              )}
            </div>
          </div>
        )}
      </Card>

      {/* Students Table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-3.5 py-2.5 min-w-[160px]">Student</th>
                  <th className="px-3.5 py-2.5 min-w-[140px]">Course</th>
                  {isConsultant ? (
                    <>
                      <th className="px-3.5 py-2.5 min-w-[100px]">DOJ</th>
                      <th className="px-3.5 py-2.5 min-w-[120px]">Sales Person</th>
                      <th className="px-3.5 py-2.5 min-w-[100px]">Status</th>
                    </>
                  ) : (
                    <>
                      <th className="px-3.5 py-2.5 min-w-[110px]">Batch</th>
                      <th className="px-3.5 py-2.5 min-w-[100px]">Attendance</th>
                      <th className="px-3.5 py-2.5 min-w-[110px]">LMS Progress</th>
                      <th className="px-3.5 py-2.5 min-w-[100px]">Fee Status</th>
                      <th className="px-3.5 py-2.5 min-w-[100px]">Placement</th>
                    </>
                  )}
                  <th className="px-3.5 py-2.5 min-w-[110px] text-right">Action</th>
                </tr>
              </thead>
              <tbody aria-busy={loadStatus === 'loading'} className="divide-y divide-slate-100">
                {loadStatus === 'loading' ? (
                  <TableSkeleton
                    columns={isConsultant ? 6 : 8}
                    rows={12}
                    rowClassName="h-[58px]"
                    cellClassName="px-3.5 py-2.5"
                  />
                ) : filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={isConsultant ? 6 : 8} className="px-3.5 py-12 text-center text-slate-500">
                      <Users className="h-10 w-10 mx-auto text-slate-300 mb-3" />
                      <h3 className="font-semibold text-slate-700 text-sm">
                        No students found matching your search
                      </h3>
                      <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                        {isFiltering
                          ? `No student records matched your search query "${search || 'the active filters'}". Try resetting or adjusting your filter criteria.`
                          : 'There are currently no enrolled students registered in the directory.'}
                      </p>
                      {isFiltering && (
                        <div className="mt-4 flex items-center justify-center space-x-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSearch('');
                              setCourseFilter('All');
                              setBatchFilter('All');
                              setStatusFilter('All');
                            }}
                            className="text-xs"
                          >
                            Reset Filters
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ) : (
                  paginatedStudents.map((stu) => (
                    <tr key={stu.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <div className="flex items-center space-x-2.5">
                          {stu.photo_url || stu.profile_photo ? (
                            <Image
                              src={stu.photo_url || stu.profile_photo || ''}
                              alt={stu.full_name}
                              width={32}
                              height={32}
                              className="h-8 w-8 rounded-full object-cover border border-slate-200 shrink-0"
                              unoptimized
                            />
                          ) : (
                            <div className="h-8 w-8 rounded-full bg-slate-100 text-slate-700 font-bold flex items-center justify-center text-[11px] shrink-0 border border-slate-200">
                              {stu.full_name?.charAt(0) || 'S'}
                            </div>
                          )}
                          <div>
                            <div className="flex items-center gap-1.5">
                              <Link
                                href={`/students/${stu.id}`}
                                className="font-semibold text-slate-900 text-xs hover:text-[#0A6ED1] transition-colors"
                              >
                                {stu.full_name}
                              </Link>
                              {(stu.student_unique_id || stu.student_code) && (
                                <span className="font-mono text-[10px] text-slate-500 bg-slate-100 border border-slate-200/60 px-1 py-0.2 rounded font-medium">
                                  {stu.student_unique_id || stu.student_code}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500 whitespace-nowrap">
                              <span className="font-medium text-slate-600">{stu.phone || stu.email}</span>
                              {stu.phone && (
                                <a
                                  href={`https://wa.me/${getCanonicalPhoneDigits('+91', stu.phone)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`Chat on WhatsApp (${stu.phone})`}
                                  className="h-5 w-5 rounded-full bg-[#25D366]/10 text-[#25D366] hover:bg-[#25D366] hover:text-white flex items-center justify-center transition-all shrink-0 border border-[#25D366]/30 shadow-2xs"
                                >
                                  <svg className="h-3 w-3 fill-current" viewBox="0 0 24 24">
                                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
                                  </svg>
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">
                        <p className="font-semibold text-slate-800 text-xs">{stu.course_name}</p>
                      </td>
                      {isConsultant ? (
                        <>
                          <td className="px-3.5 py-2.5 whitespace-nowrap text-xs text-slate-700">
                            {stu.joining_date ? formatDate(stu.joining_date) : '—'}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap text-xs text-slate-700">
                            {stu.counsellor_name || '—'}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            {(() => {
                              const effectiveStatus = (stu as any).consultant_student_status || stu.status || 'Active';
                              const badgeVariant =
                                effectiveStatus === 'Active' || effectiveStatus === 'Placed' || effectiveStatus === 'Completed'
                                  ? 'success'
                                  : effectiveStatus === 'Inactive' || effectiveStatus === 'Removed'
                                    ? 'danger'
                                    : 'secondary';
                              return (
                                <Badge variant={badgeVariant} className="whitespace-nowrap text-[11px]">
                                  {effectiveStatus}
                                </Badge>
                              );
                            })()}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <span className={`text-xs font-medium ${stu.batch_name ? 'text-slate-700' : 'text-slate-400 italic'}`}>
                              {stu.batch_name || 'Batch not assigned'}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <div className="flex items-center space-x-1.5">
                              <span className="font-bold text-slate-700 text-xs">{stu.attendance_percentage}%</span>
                              <div className="w-12 bg-slate-200 h-1.5 rounded-full overflow-hidden">
                                <div
                                  className={`h-full ${stu.attendance_percentage >= 80 ? 'bg-emerald-500' : 'bg-amber-500'
                                    }`}
                                  style={{ width: `${stu.attendance_percentage}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <div className="flex items-center space-x-1.5">
                              <span className="font-bold text-slate-700 text-xs">{stu.course_progress}%</span>
                              <div className="w-12 bg-slate-200 h-1.5 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-blue-600"
                                  style={{ width: `${stu.course_progress}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            {stu.outstanding_amount === 0 ? (
                              <Badge variant="success" className="whitespace-nowrap font-medium text-[11px]">Paid in Full</Badge>
                            ) : (
                              <div>
                                <p className="text-amber-700 font-bold text-xs leading-none">Due: {formatINR(stu.outstanding_amount)}</p>
                                <p className="text-[10px] text-slate-400 mt-0.5">Paid: {formatINR(stu.paid_amount)}</p>
                              </div>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <Badge variant="outline" className="whitespace-nowrap text-[11px]">{stu.placement_status}</Badge>
                          </td>
                        </>
                      )}
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        <Link href={`/students/${stu.id}`}>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 w-7 p-0 text-slate-600 hover:text-slate-900 hover:bg-slate-100 border-slate-200"
                            title="View Student Profile"
                          >
                            <User className="h-3.5 w-3.5" />
                          </Button>
                        </Link>
                        {role === 'super_admin' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setDeleteTargets([
                                {
                                  id: stu.id,
                                  label: stu.full_name,
                                  sublabel: `${stu.admission_number || stu.student_code || ''} · ${stu.status}`.trim(),
                                },
                              ])
                            }
                            className="h-7 w-7 p-0 ml-1 text-rose-600 border-rose-200 hover:bg-rose-50"
                            title="Permanently Delete Student (Super Admin)"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <Pagination
            page={paged.page}
            pageSize={paged.pageSize}
            totalItems={paged.totalItems}
            pageSizeOptions={[25, 50]}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => setPageSize(Math.min(50, Math.max(25, size)))}
            itemLabel="students"
          />
        </CardContent>
      </Card>

      {isImportModalOpen && (
        <BulkImportModal
          isOpen={true}
          onClose={() => setIsImportModalOpen(false)}
          defaultEntity="students"
          onSuccess={refreshList}
        />
      )}

      <SuperAdminDeleteModal
        open={deleteTargets.length > 0}
        onClose={() => setDeleteTargets([])}
        moduleKey="students"
        moduleLabel="Student"
        targets={deleteTargets}
        onDeleted={async () => {
          refreshList();
        }}
      />
    </div>
  );
}
