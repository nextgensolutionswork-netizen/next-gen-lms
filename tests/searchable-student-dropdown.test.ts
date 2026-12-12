import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { GET as studentsGetRoute } from '@/app/api/students/route';
import { matchesStudentSearch, formatStudentPrimaryId } from '@/components/ui/student-search-select';
import type { Student } from '@/types';

function makeHeaders(actor: {
  id: string;
  role: string;
  email?: string;
  institute_id?: string;
  assigned_course_ids?: string[];
  is_active?: boolean;
}) {
  const payload = encodeURIComponent(JSON.stringify({ is_active: true, ...actor }));
  const sig = generateAuthCookieSignatureSync(payload);
  return {
    cookie: `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${sig}`,
  };
}

describe('Searchable Enrolled Student Dropdown & Server Search', () => {
  const adminHeaders = makeHeaders({
    id: 'usr-admin',
    role: 'admin',
    email: 'admin@nextgenlms.in',
  });

  beforeEach(() => {
    store.hydrateFromDisk();
  });

  describe('matchesStudentSearch & formatStudentPrimaryId', () => {
    const sampleStudent = {
      id: 'stu-sample-01',
      full_name: 'Junnuru Govinda',
      student_code: 'STU-2026-0171',
      student_unique_id: 'NGERP-2026-00171',
      admission_number: 'ADM-2026-0171',
      admission_id: 'adm-guid-171',
      phone: '+91 98765 43210',
      alternate_phone: '+91 91234 56789',
      course_id: 'crs-fico-01',
      course_name: 'SAP FICO NORMAL TRAINING',
      email: 'govinda@example.com',
    } as unknown as Student;

    it('matches case-insensitively and partially by name, student ID, LMS ID, admission ID, mobile, and course name', () => {
      expect(matchesStudentSearch(sampleStudent, 'govinda')).toBe(true);
      expect(matchesStudentSearch(sampleStudent, 'stu-2026-0171')).toBe(true);
      expect(matchesStudentSearch(sampleStudent, 'ngerp-2026')).toBe(true);
      expect(matchesStudentSearch(sampleStudent, 'ADM-2026-0171')).toBe(true);
      expect(matchesStudentSearch(sampleStudent, '98765')).toBe(true);
      expect(matchesStudentSearch(sampleStudent, '91234')).toBe(true);
      expect(matchesStudentSearch(sampleStudent, 'fico normal')).toBe(true);
      expect(matchesStudentSearch(sampleStudent, 'nonexistent-xyz')).toBe(false);
    });

    it('formats primary ID cleanly with fallback order', () => {
      expect(formatStudentPrimaryId(sampleStudent)).toBe('STU-2026-0171');
    });
  });

  describe('GET /api/students server-side search, pagination & RBAC isolation', () => {
    it('filters enrolled students by name, Student ID, LMS ID, Admission ID, phone, and Course Name', async () => {
      const targetStudent = store.students[0];
      expect(targetStudent).toBeDefined();

      const queries = [
        targetStudent.full_name,
        targetStudent.student_code,
        targetStudent.student_unique_id,
        targetStudent.admission_number,
        targetStudent.phone,
        targetStudent.course_name,
      ].filter((v): v is string => Boolean(v && String(v).trim().length > 0));
      expect(queries.length).toBeGreaterThanOrEqual(4);

      for (const q of queries) {
        const res = await studentsGetRoute(
          new NextRequest(`http://localhost:3000/api/students?lean=true&page=1&page_size=25&search=${encodeURIComponent(q)}`, {
            headers: adminHeaders,
          })
        );
        expect(res.status).toBe(200);
        const data = await res.json();
        expect(data.success).toBe(true);
        expect(data.snapshot).toBeUndefined();
        expect(data.students.some((s: Student) => s.id === targetStudent.id)).toBe(true);
      }

      // Non-matching query returns empty list with pagination metadata
      const emptyRes = await studentsGetRoute(
        new NextRequest('http://localhost:3000/api/students?lean=true&page=1&page_size=25&search=NO_SUCH_STUDENT_99999', {
          headers: adminHeaders,
        })
      );
      expect(emptyRes.status).toBe(200);
      const emptyData = await emptyRes.json();
      expect(emptyData.students).toEqual([]);
      expect(emptyData.pagination.totalItems).toBe(0);
    });

    it('enforces server-side pagination and course-restricted trainer access', async () => {
      // Paginate with page_size=1
      const page1Res = await studentsGetRoute(
        new NextRequest('http://localhost:3000/api/students?lean=true&page=1&page_size=1', {
          headers: adminHeaders,
        })
      );
      expect(page1Res.status).toBe(200);
      const page1Data = await page1Res.json();
      expect(page1Data.students.length).toBeLessThanOrEqual(1);
      expect(page1Data.pagination.page).toBe(1);
      expect(page1Data.pagination.pageSize).toBe(1);

      // Trainer restricted to crs-mm-01 must NOT see crs-fico-01-only students
      const trainer = store.users.find((u) => u.role === 'trainer');
      if (trainer) {
        trainer.assigned_course_ids = ['crs-mm-01'];
        const trainerHeaders = makeHeaders({
          id: trainer.id,
          email: trainer.email,
          role: 'trainer',
          institute_id: trainer.institute_id,
          assigned_course_ids: ['crs-mm-01'],
        });
        const trainerRes = await studentsGetRoute(
          new NextRequest('http://localhost:3000/api/students?lean=true&page=1&page_size=25', {
            headers: trainerHeaders,
          })
        );
        expect(trainerRes.status).toBe(200);
        const trainerData = await trainerRes.json();
        for (const s of trainerData.students as Student[]) {
          expect(s.course_id).toBe('crs-mm-01');
        }
      }
    });
  });
});
