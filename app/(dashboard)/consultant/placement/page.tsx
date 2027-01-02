'use client';

import * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  Briefcase,
  Search,
  RotateCcw,
  ShieldAlert,
  User,
  CheckCircle,
  Trophy,
  Mic,
  FileCheck,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton, TableSkeleton } from '@/components/ui/skeleton';
import { AppErrorState } from '@/components/ui/app-design-system';
import { useAuth } from '@/components/providers/auth-provider';
import { formatDate } from '@/lib/utils/formatters';

interface ConsultantPlacementRow {
  id: string;
  student_unique_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  photo_url: string | null;
  course_id: string | null;
  course_name: string;
  training_mode: string | null;
  assigned_consultant: string | null;
  course_progress: number;
  training_status: string;
  placement_status: string;
  enrollment_status: string | null;
  is_placement_eligible: boolean | null;
  final_mock_status: string;
  final_mock_date: string | null;
  final_mock_score: number | null;
  final_mock_evaluator_name: string | null;
  transfer_status: 'Transferred' | 'Eligible' | 'Not Eligible';
  transfer_reason: string;
  resume_status: string | null;
  mock_interview_status: string | null;
  technical_interview_score: number | null;
  hr_interview_score: number | null;
  placed_company: string | null;
  placed_package_lpa: number | null;
  placed_date: string | null;
  readiness: 'Ready' | 'In Progress' | 'Not Ready';
  mock_summary: {
    total: number;
    cleared: number;
    pending: number;
    reattempt: number;
    not_cleared: number;
    latest_date: string | null;
    latest_status: string | null;
    latest_score: number | null;
  };
  applications_count: number;
  latest_application: {
    company_name: string | null;
    job_title: string | null;
    status: string;
    applied_at: string;
  } | null;
}

interface ConsultantPlacementPayload {
  success: boolean;
  summary: {
    totalStudents: number;
    inPlacement: number;
    placed: number;
    readyForPlacement: number;
    mocksCleared: number;
    applicationsTotal: number;
  };
  filters: {
    courses: Array<{ id: string; name: string }>;
  };
  students: ConsultantPlacementRow[];
}

const PLACEMENT_STATUS_OPTIONS = [
  'Not Started',
  'Resume Preparation',
  'Mock Interview',
  'Job Search',
  'Interview Scheduled',
  'Interview Completed',
  'Offer Received',
  'Placed',
];

export default function ConsultantPlacementPage() {
  const { user, role, isLoading: authLoading } = useAuth();
  const canAccess = role === 'consultant' || role === 'admin' || role === 'super_admin';

  const [search, setSearch] = React.useState('');
  const [debouncedSearch, setDebouncedSearch] = React.useState('');
  const [courseFilter, setCourseFilter] = React.useState('All');
  const [trainingModeFilter, setTrainingModeFilter] = React.useState('All');
  const [placementStatusFilter, setPlacementStatusFilter] = React.useState('All');

  const [data, setData] = React.useState<ConsultantPlacementPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const requestSeqRef = React.useRef(0);
  const abortControllerRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const loadData = React.useCallback(async () => {
    if (authLoading || !user || !canAccess) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const reqId = ++requestSeqRef.current;

    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
      if (courseFilter !== 'All') params.set('course_id', courseFilter);
      if (trainingModeFilter !== 'All') params.set('training_mode', trainingModeFilter);
      if (placementStatusFilter !== 'All') params.set('placement_status', placementStatusFilter);

      const res = await fetch(`/api/consultant/placement?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Failed to load consultant placement records.');
      }
      if (reqId !== requestSeqRef.current) return;
      setData(json as ConsultantPlacementPayload);
    } catch (err: any) {
      if (err?.name === 'AbortError' || reqId !== requestSeqRef.current) return;
      setError(err?.message || 'Unable to load placement records.');
    } finally {
      if (reqId === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [authLoading, user, canAccess, debouncedSearch, courseFilter, trainingModeFilter, placementStatusFilter]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [loadData]);

  if (!authLoading && !user) {
    return (
      <AppErrorState
        title="Authentication Required"
        message="Please sign in to view placement readiness for your assigned students."
      />
    );
  }

  if (!authLoading && !canAccess) {
    return (
      <div className="max-w-md mx-auto my-16 text-center space-y-4">
        <div className="h-12 w-12 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Access Restricted</h2>
        <p className="text-xs text-slate-500">
          This read-only placement tracking view is reserved for Consultants and Administration.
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

  if (error && !data) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Placement Tracking</h1>
        <AppErrorState
          title="Unable to load placement tracking"
          message={error}
          onRetry={() => void loadData()}
        />
      </div>
    );
  }

  const rows = data?.students || [];
  const summary = data?.summary;
  const isInitialLoading = loading && !data;
  const isFiltering =
    search.trim() !== '' ||
    courseFilter !== 'All' ||
    trainingModeFilter !== 'All' ||
    placementStatusFilter !== 'All';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <Briefcase className="h-6 w-6 text-[#0A6ED1]" />
            <span>Placement Tracking</span>
          </h1>
          {isInitialLoading ? (
            <Skeleton className="h-5 w-24 rounded-full" aria-hidden="true" />
          ) : (
            <Badge
              variant="outline"
              className="text-xs font-semibold bg-blue-50 text-blue-700 border-blue-200"
            >
              {summary?.totalStudents ?? 0} Assigned Students
            </Badge>
          )}
          <Badge variant="secondary" className="text-[11px] font-medium">
            Read-Only
          </Badge>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/students">
            <Button variant="outline" size="sm" className="text-xs">
              All Students
            </Button>
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadData()}
            disabled={loading}
            className="text-xs flex items-center space-x-1 text-slate-700 hover:text-slate-900"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            <span>{loading && data ? 'Refreshing' : 'Refresh'}</span>
          </Button>
        </div>
      </div>

      {/* Summary KPI Strip */}
      {isInitialLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Card key={i} className="p-3.5 animate-pulse space-y-2">
              <div className="h-3 w-20 bg-slate-200 rounded" />
              <div className="h-6 w-12 bg-slate-200 rounded" />
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Card className="p-3.5 border-l-4 border-l-[#0A6ED1] shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              In Placement
            </p>
            <p className="text-xl font-bold text-slate-900 mt-0.5">{summary?.inPlacement ?? 0}</p>
          </Card>
          <Card className="p-3.5 border-l-4 border-l-teal-500 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
              <CheckCircle className="h-3 w-3 text-teal-600" />
              <span>Ready</span>
            </p>
            <p className="text-xl font-bold text-teal-700 mt-0.5">
              {summary?.readyForPlacement ?? 0}
            </p>
          </Card>
          <Card className="p-3.5 border-l-4 border-l-emerald-500 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
              <Trophy className="h-3 w-3 text-emerald-600" />
              <span>Placed</span>
            </p>
            <p className="text-xl font-bold text-emerald-700 mt-0.5">{summary?.placed ?? 0}</p>
          </Card>
          <Card className="p-3.5 border-l-4 border-l-indigo-500 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
              <Mic className="h-3 w-3 text-indigo-600" />
              <span>Mocks Cleared</span>
            </p>
            <p className="text-xl font-bold text-indigo-700 mt-0.5">
              {summary?.mocksCleared ?? 0}
            </p>
          </Card>
          <Card className="p-3.5 border-l-4 border-l-amber-500 shadow-xs col-span-2 lg:col-span-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1">
              <FileCheck className="h-3 w-3 text-amber-600" />
              <span>Applications</span>
            </p>
            <p className="text-xl font-bold text-amber-700 mt-0.5">
              {summary?.applicationsTotal ?? 0}
            </p>
          </Card>
        </div>
      )}

      {/* Search & Filters */}
      <Card className="p-3">
        <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search student, ID, course, status..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-[#0A6ED1]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <select
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
              className="text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-700 font-medium"
            >
              <option value="All">All Courses</option>
              {(data?.filters.courses || []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={trainingModeFilter}
              onChange={(e) => setTrainingModeFilter(e.target.value)}
              className="text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-700 font-medium"
            >
              <option value="All">All Modes</option>
              <option value="Online">Online</option>
              <option value="Offline">Offline</option>
            </select>

            <select
              value={placementStatusFilter}
              onChange={(e) => setPlacementStatusFilter(e.target.value)}
              className="text-xs bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 text-slate-700 font-medium"
            >
              <option value="All">All Placement Statuses</option>
              {PLACEMENT_STATUS_OPTIONS.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>

            {isFiltering && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setCourseFilter('All');
                  setTrainingModeFilter('All');
                  setPlacementStatusFilter('All');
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

      {error && data && (
        <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center justify-between">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={() => void loadData()} className="h-7 text-xs">
            Retry
          </Button>
        </div>
      )}

      {/* Placement Tracking Table */}
      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-[11px] text-slate-600 uppercase border-b border-slate-100 font-semibold">
                <tr>
                  <th className="px-3.5 py-2.5 min-w-[180px]">Student</th>
                  <th className="px-3.5 py-2.5 min-w-[110px]">Student ID</th>
                  <th className="px-3.5 py-2.5 min-w-[160px]">Course &amp; Mode</th>
                  <th className="px-3.5 py-2.5 min-w-[100px]">Progress</th>
                  <th className="px-3.5 py-2.5 min-w-[130px]">Final Mock</th>
                  <th className="px-3.5 py-2.5 min-w-[120px]">Eligibility</th>
                  <th className="px-3.5 py-2.5 min-w-[150px]">Placement Status</th>
                  <th className="px-3.5 py-2.5 min-w-[120px]">History</th>
                  <th className="px-3.5 py-2.5 min-w-[80px] text-right">Profile</th>
                </tr>
              </thead>
              <tbody aria-busy={loading} className="divide-y divide-slate-100">
                {loading && !data ? (
                  <TableSkeleton
                    columns={9}
                    rows={8}
                    rowClassName="h-[58px]"
                    cellClassName="px-3.5 py-2.5"
                  />
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-3.5 py-12 text-center text-slate-500">
                      <Briefcase className="h-10 w-10 mx-auto text-slate-300 mb-3" />
                      <h3 className="font-semibold text-slate-700 text-sm">
                        No placement records found
                      </h3>
                      <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                        {isFiltering
                          ? 'No assigned students matched your current search or filters.'
                          : 'There are currently no assigned students available for placement tracking.'}
                      </p>
                      {isFiltering && (
                        <div className="mt-4">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSearch('');
                              setCourseFilter('All');
                              setTrainingModeFilter('All');
                              setPlacementStatusFilter('All');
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
                  rows.map((stu) => {
                    const statusVariant =
                      stu.placement_status === 'Placed' || stu.placement_status === 'Offer Received'
                        ? 'success'
                        : stu.placement_status === 'Not Started'
                          ? 'outline'
                          : 'secondary';

                    return (
                      <tr key={stu.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="flex items-center space-x-2.5">
                            {stu.photo_url ? (
                              <Image
                                src={stu.photo_url}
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
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                {stu.phone || stu.email}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap font-mono text-[11px] text-slate-700">
                          {stu.student_unique_id}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <p className="font-semibold text-slate-800">{stu.course_name}</p>
                          <p className="text-[11px] text-slate-500">{stu.training_mode || '—'}</p>
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="flex items-center space-x-1.5">
                            <span className="font-bold text-slate-700">{stu.course_progress}%</span>
                            <div className="w-12 bg-slate-200 h-1.5 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#0A6ED1]"
                                style={{
                                  width: `${Math.min(100, Math.max(0, stu.course_progress))}%`,
                                }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div>
                            <Badge
                              variant={
                                stu.final_mock_status === 'Cleared'
                                  ? 'success'
                                  : stu.final_mock_status === 'Not Cleared'
                                    ? 'danger'
                                    : stu.final_mock_status === 'Scheduled' ||
                                        stu.final_mock_status === 'Reattempt'
                                      ? 'info'
                                      : 'secondary'
                              }
                              className="text-[11px]"
                            >
                              {stu.final_mock_status}
                            </Badge>
                            <p className="text-[10px] text-slate-500 mt-0.5">
                              {stu.final_mock_date ? formatDate(stu.final_mock_date) : 'No date'}
                              {stu.final_mock_score !== null ? ` · ${stu.final_mock_score}` : ''}
                            </p>
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <Badge
                            variant={
                              stu.transfer_status === 'Transferred'
                                ? 'success'
                                : stu.transfer_status === 'Eligible'
                                  ? 'info'
                                  : 'outline'
                            }
                            className="text-[11px]"
                            title={stu.transfer_reason}
                          >
                            {stu.transfer_status}
                          </Badge>
                          {stu.resume_status && (
                            <p className="text-[10px] text-slate-500 mt-0.5 truncate max-w-[120px]">
                              Resume: {stu.resume_status}
                            </p>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <Badge variant={statusVariant} className="text-[11px]">
                            {stu.placement_status}
                          </Badge>
                          {stu.placed_company && (
                            <p className="text-[10px] text-emerald-700 font-medium mt-0.5">
                              {stu.placed_company}
                              {stu.placed_package_lpa ? ` · ${stu.placed_package_lpa} LPA` : ''}
                            </p>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          {stu.applications_count === 0 ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <div>
                              <p className="font-medium text-slate-800">
                                {stu.applications_count}{' '}
                                {stu.applications_count === 1 ? 'application' : 'applications'}
                              </p>
                              {stu.latest_application && (
                                <p className="text-[10px] text-slate-500 truncate max-w-[140px]">
                                  {stu.latest_application.status} ·{' '}
                                  {formatDate(stu.latest_application.applied_at)}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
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
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
