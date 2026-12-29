import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  liveEnabled: true,
  tables: {
    students: [] as any[],
    admissions: [] as any[],
    courses: [] as any[],
    student_dashboard_profiles: [] as any[],
    profiles: [] as any[],
  },
  coursesInCalls: [] as string[][],
}));

vi.mock('@/lib/auth/payment-session', () => ({
  authenticatePaymentRequest: vi.fn(),
}));

vi.mock('@/lib/supabase/db', async () => {
  const actual = await vi.importActual<typeof import('@/lib/supabase/db')>('@/lib/supabase/db');
  return {
    ...actual,
    isLiveSupabaseEnabled: () => mockState.liveEnabled,
  };
});

function createQueryBuilder(table: keyof typeof mockState.tables) {
  let rows = [...(mockState.tables[table] || [])];
  let wantCount = false;
  let headOnly = false;
  let rangeStart = 0;
  let rangeEnd = Infinity;

  const builder: any = {
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      if (opts?.count === 'exact') wantCount = true;
      if (opts?.head) headOnly = true;
      return builder;
    },
    eq(col: string, val: any) {
      rows = rows.filter((r) => r[col] === val);
      return builder;
    },
    neq(col: string, val: any) {
      rows = rows.filter((r) => r[col] !== val);
      return builder;
    },
    gt(col: string, val: any) {
      rows = rows.filter((r) => Number(r[col] || 0) > Number(val));
      return builder;
    },
    in(col: string, vals: any[]) {
      if (table === 'courses' && col === 'id') {
        mockState.coursesInCalls.push(vals.map(String));
      }
      const set = new Set(vals.map(String));
      rows = rows.filter((r) => r[col] != null && set.has(String(r[col])));
      return builder;
    },
    or(expr: string) {
      // Minimal support for institute_id.eq.X,institute_id.is.null
      const parts = expr.split(',').map((p) => p.trim());
      rows = rows.filter((r) =>
        parts.some((p) => {
          const isNull = p.match(/^(\w+)\.is\.null$/);
          if (isNull) return r[isNull[1]] == null;
          const eq = p.match(/^(\w+)\.eq\.(.+)$/);
          if (eq) return String(r[eq[1]]) === eq[2];
          return true;
        })
      );
      return builder;
    },
    order() {
      return builder;
    },
    range(from: number, to: number) {
      rangeStart = from;
      rangeEnd = to;
      return builder;
    },
    then(resolve: any, reject: any) {
      const total = rows.length;
      const sliced = headOnly ? null : rows.slice(rangeStart, rangeEnd + 1);
      return Promise.resolve({
        data: sliced,
        count: wantCount ? total : undefined,
        error: null,
      }).then(resolve, reject);
    },
  };
  return builder;
}

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: keyof typeof mockState.tables) => createQueryBuilder(table),
  }),
}));

import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { GET } from '@/app/api/students/route';
import { store } from '@/lib/services/data-store';

describe('Enrolled Students /students Course Column Resolution Fix', () => {
  const originalCourses = [...store.courses];

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.liveEnabled = true;
    mockState.coursesInCalls = [];
    store.courses = [];
    mockState.tables = {
      students: [
        {
          id: 'stu-db-only',
          user_id: 'u-1',
          admission_id: 'adm-1',
          student_code: 'STU-001',
          admission_number: 'ADM-001',
          full_name: 'DB Only Course Student',
          email: 'dbonly@example.com',
          phone: '9999900001',
          course_id: 'crs-old-student',
          status: 'Active',
          total_fee: 40000,
          paid_amount: 20000,
          outstanding_amount: 20000,
          attendance_percentage: 90,
          course_progress: 50,
          placement_status: 'Not Started',
          tenant_id: 'default',
          institute_id: 'inst-1',
          institute_name: 'Institute 1',
          created_at: '2026-12-01T10:00:00Z',
        },
        {
          id: 'stu-unassigned',
          user_id: 'u-2',
          admission_id: null,
          student_code: 'STU-002',
          admission_number: 'ADM-002',
          full_name: 'Unassigned Student',
          email: 'unassigned@example.com',
          phone: '9999900002',
          course_id: null,
          status: 'Active',
          total_fee: 0,
          paid_amount: 0,
          outstanding_amount: 0,
          attendance_percentage: 0,
          course_progress: 0,
          placement_status: 'Not Started',
          tenant_id: 'default',
          institute_id: 'inst-1',
          institute_name: 'Institute 1',
          created_at: '2026-12-01T09:00:00Z',
        },
        {
          id: 'stu-store-fallback',
          user_id: 'u-3',
          admission_id: null,
          student_code: 'STU-003',
          admission_number: 'ADM-003',
          full_name: 'Fallback Student',
          email: 'fallback@example.com',
          phone: '9999900003',
          course_id: 'crs-store-only',
          status: 'Active',
          total_fee: 30000,
          paid_amount: 30000,
          outstanding_amount: 0,
          attendance_percentage: 95,
          course_progress: 80,
          placement_status: 'Ready',
          tenant_id: 'default',
          institute_id: 'inst-1',
          institute_name: 'Institute 1',
          created_at: '2026-12-01T08:00:00Z',
        },
        {
          id: 'stu-other-inst',
          user_id: 'u-4',
          admission_id: null,
          student_code: 'STU-004',
          admission_number: 'ADM-004',
          full_name: 'Other Institute Student',
          email: 'otherinst@example.com',
          phone: '9999900004',
          course_id: 'crs-adm-db-only',
          status: 'Active',
          total_fee: 35000,
          paid_amount: 10000,
          outstanding_amount: 25000,
          attendance_percentage: 70,
          course_progress: 25,
          placement_status: 'Not Started',
          tenant_id: 'default',
          institute_id: 'inst-2',
          institute_name: 'Institute 2',
          created_at: '2026-12-01T07:00:00Z',
        },
      ],
      admissions: [
        {
          id: 'adm-1',
          admission_number: 'ADM-001',
          course_id: 'crs-adm-db-only',
          counsellor_id: null,
          counsellor_name: null,
          institute_id: 'inst-1',
          institute_name: 'Institute 1',
          training_category: 'Normal',
          training_mode: 'Online',
        },
      ],
      courses: [
        { id: 'crs-adm-db-only', course_name: 'SAP S/4HANA FICO Live DB' },
        { id: 'crs-old-student', course_name: 'Legacy Student Course' },
      ],
      student_dashboard_profiles: [],
      profiles: [],
    };
    store.courses = [
      {
        id: 'crs-store-only',
        course_name: 'Store Fallback Course',
        course_code: 'SF-101',
        description: '',
        duration_weeks: 8,
        category: 'SAP Functional',
        price: 30000,
        status: 'Published',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      } as any,
    ];
  });

  afterEach(() => {
    store.courses = originalCourses;
  });

  it('batch-loads DB-only courses in one query, prefers admission course_id, falls back to store.courses, leaves unassigned empty, and isolates institutes', async () => {
    vi.mocked(authenticatePaymentRequest).mockResolvedValue({
      id: 'usr-admin-inst1',
      email: 'admin.inst1@example.com',
      full_name: 'Inst 1 Admin',
      role: 'admin',
      is_active: true,
      tenant_id: 'default',
      institute_id: 'inst-1',
      allowed_institutes: ['inst-1'],
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    });

    const res = await GET(new NextRequest('http://localhost:3000/api/students?page=1&pageSize=25'));
    expect(res.status).toBe(200);
    const json = await res.json();

    // Only one batched .in('id', ...) query against public.courses (no N+1)
    expect(mockState.coursesInCalls).toHaveLength(1);

    // Institute isolation: stu-other-inst (inst-2) is excluded
    const ids = json.students.map((s: any) => s.id);
    expect(ids).toContain('stu-db-only');
    expect(ids).toContain('stu-unassigned');
    expect(ids).toContain('stu-store-fallback');
    expect(ids).not.toContain('stu-other-inst');

    // Admission course_id wins over student course_id and resolves DB-only course
    const dbStu = json.students.find((s: any) => s.id === 'stu-db-only');
    expect(dbStu.course_id).toBe('crs-adm-db-only');
    expect(dbStu.course_name).toBe('SAP S/4HANA FICO Live DB');

    // Unassigned student has no invented course name
    const unassignedStu = json.students.find((s: any) => s.id === 'stu-unassigned');
    expect(unassignedStu.course_name).toBeFalsy();

    // Store fallback works when DB courses query has no row for a legacy ID
    const fallbackStu = json.students.find((s: any) => s.id === 'stu-store-fallback');
    expect(fallbackStu.course_name).toBe('Store Fallback Course');
  });

  it('renders readable "Course not assigned" fallback in table cell and CSV export', () => {
    const pageSrc = fs.readFileSync(path.resolve('app/(dashboard)/students/page.tsx'), 'utf8');
    expect(pageSrc).toContain('Course not assigned');
    expect(pageSrc).toMatch(/'Course':\s*s\.course_name\?\.trim\(\)\s*\|\|\s*'Course not assigned'/);
  });
});
