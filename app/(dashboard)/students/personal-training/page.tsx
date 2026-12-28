'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  Users,
  Search,
  RotateCcw,
  ShieldAlert,
  User,
  GraduationCap,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton, TableSkeleton } from '@/components/ui/skeleton';
import { AppErrorState } from '@/components/ui/app-design-system';
import { Pagination } from '@/components/ui/pagination';
import { usePagination } from '@/lib/hooks/use-pagination';
import { useAuth } from '@/components/providers/auth-provider';
import { useRecordLoad } from '@/lib/hooks/use-record-load';
import { formatDate } from '@/lib/utils/formatters';
import { getCanonicalPhoneDigits } from '@/lib/utils/phone-validation';
import {
  getStudentsPaginated,
  StudentDirectorySummary,
  StudentPaginationMeta,
} from '@/lib/services/student-service';
import type { Student } from '@/types';

export default function PersonalTrainingStudentsPage() {
  const { user, role, hasPermission, isLoading: authLoading } = useAuth();
  const canAccessStudents =
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'consultant' ||
    role === 'trainer' ||
    role === 'onboarding_team' ||
    hasPermission('students:read');

  const [search, setSearch] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('All');

  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const { page: currentPage, pageSize, setPage: setCurrentPage, setPageSize, resetPage } =
    usePagination({ defaultPageSize: 25 });
  const [paginationMeta, setPaginationMeta] = React.useState<StudentPaginationMeta>({
    page: 1,
    pageSize: 25,
    totalItems: 0,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false,
  });
  const [directorySummary, setDirectorySummary] = React.useState<StudentDirectorySummary | null>(
    null
  );

  const loadStudents = React.useCallback(
    async (signal: AbortSignal) => {
      const res = await getStudentsPaginated(
        {
          training_type: 'personal',
          status: statusFilter,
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
    [statusFilter, debouncedSearch, currentPage, pageSize]
  );

  const { data, status: loadStatus, error: loadError, reload } = useRecordLoad<Student[]>(
    !authLoading && user?.id && canAccessStudents ? user.id : null,
    loadStudents
  );
  const students = React.useMemo(() => data || [], [data]);
  const isInitialLoading = loadStatus === 'loading' && !data;
  const isRefreshing = loadStatus === 'loading' && Boolean(data);

  const isFirstFilterRun = React.useRef(true);
  React.useEffect(() => {
    if (isFirstFilterRun.current) {
      isFirstFilterRun.current = false;
      return;
    }
    resetPage();
  }, [debouncedSearch, statusFilter, resetPage]);

  if (!authLoading && !user) {
    return (
      <AppErrorState
        title="Authentication Required"
        message="Please sign in to view Personal Training students."
      />
    );
  }

  if (canAccessStudents && loadStatus === 'error' && !data) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Personal Training</h1>
        <AppErrorState
          title="Unable to load Personal Training students"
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
          You do not have authorization to view Personal Training students.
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

  const isFiltering = search.trim() !== '' || statusFilter !== 'All';
  const isConsultant = role === 'consultant';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <GraduationCap className="h-6 w-6 text-[#0A6ED1]" />
            <span>Personal Training</span>
          </h1>
          {isInitialLoading ? (
            <Skeleton className="h-5 w-24 rounded-full" aria-hidden="true" />
          ) : (
            <Badge
              variant="outline"
              className="text-xs font-semibold bg-blue-50 text-blue-700 border-blue-200"
            >
              {paginationMeta.totalItems} Students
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
        <div className="flex items-center gap-2">
          <Link href="/students">
            <Button variant="outline" size="sm" className="text-xs">
              View All Students
            </Button>
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void reload()}
            disabled={loadStatus === 'loading'}
            className="text-xs flex items-center space-x-1 text-slate-700 hover:text-slate-900"
            title="Refresh Personal Training students"
          >
            <RotateCcw
              className={`h-3.5 w-3.5 ${
                loadStatus === 'loading' ? 'animate-spin motion-reduce:animate-none' : ''
              }`}
            />
            <span>{isRefreshing ? 'Refreshing' : 'Refresh'}</span>
          </Button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      {isInitialLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={i} className="p-3.5 animate-pulse space-y-2">
              <div className="h-3 w-24 bg-slate-200 rounded" />
              <div className="h-6 w-12 bg-slate-200 rounded" />
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          <Card className="p-3.5 border-l-4 border-l-[#0A6ED1] shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Personal Training Students
            </p>
            <p className="text-xl font-bold text-slate-900 mt-0.5">
              {directorySummary?.totalStudents ?? paginationMeta.totalItems}
            </p>
          </Card>
          <Card className="p-3.5 border-l-4 border-l-emerald-500 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Active
            </p>
            <p className="text-xl font-bold text-emerald-700 mt-0.5">
              {directorySummary?.activeLearners ??
                students.filter(
                  (s) => ((s as any).consultant_student_status || s.status || 'Active') === 'Active'
                ).length}
            </p>
          </Card>
          <Card className="p-3.5 border-l-4 border-l-blue-500 shadow-xs col-span-2 lg:col-span-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Completed
            </p>
            <p className="text-xl font-bold text-blue-700 mt-0.5">
              {directorySummary?.completedLearners ??
                students.filter(
                  (s) =>
                    ((s as any).consultant_student_status || s.status || 'Active') === 'Completed'
                ).length}
            </p>
          </Card>
        </div>
      )}

      {/* Search & Status Filter */}
      <Card className="p-3">
        <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by name, student ID, email, phone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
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

            {isFiltering && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setStatusFilter('All');
                }}
                className="text-xs h-8 px-2 text-slate-500 hover:text-slate-800"
              >
                <RotateCcw className="h-3 w-3 mr-1" />
                <span>Reset</span>
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Personal Training Students Table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-3.5 py-2.5 min-w-[180px]">Student</th>
                  <th className="px-3.5 py-2.5 min-w-[110px]">Student ID</th>
                  <th className="px-3.5 py-2.5 min-w-[170px]">Course</th>
                  <th className="px-3.5 py-2.5 min-w-[130px]">Assigned Consultant</th>
                  <th className="px-3.5 py-2.5 min-w-[100px]">DOJ</th>
                  <th className="px-3.5 py-2.5 min-w-[100px]">Progress</th>
                  <th className="px-3.5 py-2.5 min-w-[100px]">Status</th>
                  <th className="px-3.5 py-2.5 min-w-[90px] text-right">Plan</th>
                </tr>
              </thead>
              <tbody aria-busy={loadStatus === 'loading'} className="divide-y divide-slate-100">
                {loadStatus === 'loading' ? (
                  <TableSkeleton
                    columns={8}
                    rows={8}
                    rowClassName="h-[58px]"
                    cellClassName="px-3.5 py-2.5"
                  />
                ) : students.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3.5 py-12 text-center text-slate-500">
                      <Users className="h-10 w-10 mx-auto text-slate-300 mb-3" />
                      <h3 className="font-semibold text-slate-700 text-sm">
                        No Personal Training students found
                      </h3>
                      <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                        {isFiltering
                          ? 'No assigned Personal Training records matched your search or status filter.'
                          : 'There are currently no Personal Training students assigned to your account.'}
                      </p>
                      {isFiltering && (
                        <div className="mt-4">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSearch('');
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
                  students.map((stu) => {
                    const effectiveStatus =
                      (stu as any).consultant_student_status || stu.status || 'Active';
                    const badgeVariant =
                      effectiveStatus === 'Active' ||
                      effectiveStatus === 'Placed' ||
                      effectiveStatus === 'Completed'
                        ? 'success'
                        : effectiveStatus === 'Inactive' || effectiveStatus === 'Removed'
                          ? 'danger'
                          : 'secondary';
                    const progressVal =
                      typeof stu.course_progress === 'number' ? stu.course_progress : 0;

                    return (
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
                              <Link
                                href={`/students/${stu.id}`}
                                className="font-semibold text-slate-900 text-xs hover:text-[#0A6ED1] transition-colors"
                              >
                                {stu.full_name}
                              </Link>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500">
                                <span>{stu.phone || stu.email}</span>
                                {stu.phone && (
                                  <a
                                    href={`https://wa.me/${getCanonicalPhoneDigits('+91', stu.phone)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={`Chat on WhatsApp (${stu.phone})`}
                                    className="h-4 w-4 rounded-full bg-[#25D366]/10 text-[#25D366] hover:bg-[#25D366] hover:text-white flex items-center justify-center transition-all shrink-0"
                                  >
                                    <svg className="h-2.5 w-2.5 fill-current" viewBox="0 0 24 24">
                                      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z" />
                                    </svg>
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap font-mono text-[11px] text-slate-700">
                          {stu.student_unique_id || stu.student_code || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap font-semibold text-slate-800">
                          {stu.course_name || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap text-slate-700">
                          {stu.consultant_name?.trim() || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap text-slate-700">
                          {stu.joining_date ? formatDate(stu.joining_date) : '—'}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="flex items-center space-x-1.5">
                            <span className="font-bold text-slate-700">{progressVal}%</span>
                            <div className="w-14 bg-slate-200 h-1.5 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#0A6ED1]"
                                style={{ width: `${Math.min(100, Math.max(0, progressVal))}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <Badge variant={badgeVariant} className="whitespace-nowrap text-[11px]">
                            {effectiveStatus}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                          <Link href={`/students/${stu.id}`}>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-[11px] text-slate-700 hover:text-[#0A6ED1] border-slate-200"
                              title="View Plan vs Actual Progress"
                            >
                              <User className="h-3.5 w-3.5 mr-1" />
                              <span>Plan</span>
                            </Button>
                          </Link>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <Pagination
            page={paginationMeta.page}
            pageSize={paginationMeta.pageSize}
            totalItems={paginationMeta.totalItems}
            pageSizeOptions={[25, 50]}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => setPageSize(Math.min(50, Math.max(25, size)))}
            itemLabel="students"
          />
        </CardContent>
      </Card>
    </div>
  );
}
