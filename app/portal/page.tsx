'use client';

import * as React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { AlertCircle, ArrowLeft, LogOut } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DashboardSkeleton } from '@/components/ui/app-design-system';
import { useAuth } from '@/components/providers/auth-provider';
import { store } from '@/lib/services/data-store';
import { getCourses, getModulesForCourse } from '@/lib/services/academics-service';
import type { Course, CourseModule, ModuleMockInterview, Student } from '@/types';

const StudentDashboardHub = dynamic(
  () => import('@/components/portal/student-dashboard-hub').then((mod) => mod.StudentDashboardHub),
  {
    ssr: false,
    loading: () => <DashboardSkeleton kpiCount={4} />,
  }
);

export default function StudentPortalPage() {
  const { user, logout, isLoading: authLoading } = useAuth();
  const mounted = React.useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );

  const [portalStudent, setPortalStudent] = React.useState<Student | null>(null);
  const [portalCourse, setPortalCourse] = React.useState<Course | null>(null);
  const [coursesList, setCoursesList] = React.useState<Course[]>(() => store.courses || []);
  const [modules, setModules] = React.useState<CourseModule[]>([]);
  const [mockInterviews, setMockInterviews] = React.useState<ModuleMockInterview[]>([]);
  const [hydrating, setHydrating] = React.useState(true);
  const [portalRevoked, setPortalRevoked] = React.useState(false);

  React.useEffect(() => {
    if (authLoading || !user?.id) return;
    let active = true;
    Promise.all([
      fetch('/api/portal/me', { cache: 'no-store', credentials: 'same-origin' })
        .then((res) => res.json())
        .catch(() => null),
      getCourses().catch(() => store.courses || []),
    ])
      .then(([meJson, loadedCourses]) => {
        if (!active) return;
        if (meJson?.code === 'PORTAL_ACCESS_REVOKED' || meJson?.student?.portal_access_status === 'Revoked') {
          setPortalRevoked(true);
          setPortalStudent(null);
        } else if (meJson?.success) {
          setPortalRevoked(false);
          setPortalStudent(meJson.student || null);
          setPortalCourse(meJson.course || null);
        }
        setCoursesList(loadedCourses);
      })
      .finally(() => {
        if (active) setHydrating(false);
      });
    return () => {
      active = false;
    };
  }, [authLoading, user?.id]);

  const student = React.useMemo(() => {
    if (portalStudent) return portalStudent;
    if (!user) return null;
    const localStudents = store.students || [];
    const found = localStudents.find(
      (s) =>
        s.email?.toLowerCase() === user.email?.toLowerCase() ||
        s.id === user.id ||
        s.user_id === user.id
    );
    if (found) return found;
    if (user.role !== 'student' && localStudents.length > 0) {
      return localStudents[0];
    }
    return null;
  }, [portalStudent, user]);

  const studentCourseId = student?.course_id;
  const course = React.useMemo(() => {
    if (portalCourse) return portalCourse;
    if (!studentCourseId) return null;
    return coursesList.find((c) => c.id === studentCourseId) || null;
  }, [portalCourse, studentCourseId, coursesList]);

  React.useEffect(() => {
    if (!student?.id) return;
    let active = true;
    if (student.course_id) {
      getModulesForCourse(student.course_id)
        .then((mods) => {
          if (active) setModules(mods);
        })
        .catch(() => {});
    }
    fetch(`/api/academics/mock-interviews?student_id=${encodeURIComponent(student.id)}`, {
      cache: 'no-store',
    })
      .then((res) => res.json())
      .then((data) => {
        if (active && data?.success && Array.isArray(data.interviews)) {
          setMockInterviews(data.interviews);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [student?.id, student?.course_id]);

  if (!mounted || authLoading || (hydrating && !student)) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900" role="status" aria-label="Loading Student Portal">
        <header className="h-14 bg-slate-900 border-b border-slate-800 px-4 flex items-center justify-between">
          <div className="h-5 w-44 bg-slate-700 rounded animate-pulse" />
          <div className="h-8 w-24 bg-slate-800 rounded-lg animate-pulse" />
        </header>
        <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
          <div className="h-28 rounded-xl bg-white border border-slate-200 p-4 animate-pulse flex items-center gap-4">
            <div className="h-14 w-14 rounded-full bg-slate-200 shrink-0" />
            <div className="space-y-2 flex-1">
              <div className="h-5 w-48 bg-slate-200 rounded" />
              <div className="h-3.5 w-72 bg-slate-100 rounded" />
            </div>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="h-20 rounded-xl bg-white border border-slate-200 p-3.5 animate-pulse space-y-2">
                <div className="h-3 w-24 bg-slate-200 rounded" />
                <div className="h-6 w-14 bg-slate-200 rounded" />
              </div>
            ))}
          </div>
          <div className="h-64 rounded-xl bg-white border border-slate-200 p-4 animate-pulse space-y-3">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="h-8 w-full bg-slate-100 rounded" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (portalRevoked || student?.portal_access_status === 'Revoked') {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <Card className="max-w-md w-full bg-slate-900 border-slate-800 text-white p-6 text-center space-y-4">
          <div className="h-14 w-14 rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto">
            <AlertCircle className="h-7 w-7" />
          </div>
          <h2 className="text-xl font-bold">Portal Access Revoked</h2>
          <p className="text-xs text-slate-300">
            Your student portal access is currently revoked. Please contact your Admissions / Sales
            representative to schedule your rejoining and restore portal access.
          </p>
          <div className="pt-2 flex justify-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => logout()}
              className="text-xs text-slate-300 border-slate-700 hover:bg-slate-800"
            >
              Sign Out
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  if (!student) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <Card className="max-w-md w-full bg-slate-900 border-slate-800 text-white p-6 text-center space-y-4">
          <div className="h-14 w-14 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto">
            <AlertCircle className="h-7 w-7" />
          </div>
          <h2 className="text-xl font-bold">No Active Enrollment Found</h2>
          <p className="text-xs text-slate-300">
            Your user account is not currently associated with an active student enrollment. Please
            contact admissions or administrative support to activate your portal.
          </p>
          <div className="pt-2 flex justify-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => logout()}
              className="text-xs text-slate-300 border-slate-700 hover:bg-slate-800"
            >
              Sign Out
            </Button>
            <Link href="/login">
              <Button variant="sap" size="sm" className="text-xs">
                Back to Login
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans pb-12">
      {/* Student Portal Navigation Bar */}
      <header className="bg-slate-900 text-white border-b border-slate-800 sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            {user?.role && user.role !== 'student' && (
              <Link
                href="/dashboard"
                className="text-slate-400 hover:text-white mr-2"
                title="Return to Admin Panel"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
            )}
            <div className="bg-white/95 rounded-lg shadow-sm flex items-center justify-center shrink-0 px-1.5 py-0.5">
              <Image
                src="/images/nextgen-logo.webp"
                alt="Next-Gen ERP Solutions"
                width={84}
                height={40}
                priority
                className="h-9 w-[76px] object-contain"
              />
            </div>
            <div>
              <h1 className="font-bold text-sm tracking-wide text-white leading-tight">
                Student Learning Portal
              </h1>
              <p className="text-[10px] text-blue-300">Next-Gen ERP Solutions</p>
            </div>
          </div>

          <div className="flex items-center space-x-3 text-xs">
            <span className="hidden sm:inline-block text-slate-300">
              Welcome, <strong className="text-white">{student.full_name}</strong> (
              {student.student_unique_id || student.student_code})
            </span>
            {user?.role && user.role !== 'student' && (
              <Link href="/dashboard">
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700"
                >
                  Staff Admin Panel
                </Button>
              </Link>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => logout()}
              className="text-xs bg-slate-800 text-red-300 border-slate-700 hover:bg-red-950/60 hover:text-red-200 hover:border-red-800 flex items-center space-x-1.5"
              title="Sign out of student account"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Main 5-Tab Student Dashboard */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        <StudentDashboardHub
          student={student}
          courseName={course?.course_name || student.course_name || 'SAP Course'}
          modules={modules}
          mockInterviews={mockInterviews}
        />
      </main>
    </div>
  );
}
