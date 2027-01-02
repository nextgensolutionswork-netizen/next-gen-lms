import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateFinalMockPlacementEligibility } from '@/lib/utils/placement-eligibility';
import type { CourseModule, ModuleMockInterview } from '@/types';

const ROUTE_PATH = path.join(process.cwd(), 'app/api/students/[id]/move-to-placement/route.ts');

describe('BUG-004: Move to Placement API authoritative schema & eligibility guards', () => {
  it('never selects nonexistent students.course_name and resolves course_name from public.courses', () => {
    const src = fs.readFileSync(ROUTE_PATH, 'utf8').replace(/\r\n/g, '\n');

    const studentsSelectMatch = src.match(/\.from\('students'\)\s*\.select\((['"])([^'"]+)\1\)/);
    expect(studentsSelectMatch).not.toBeNull();
    expect(studentsSelectMatch?.[2]).not.toContain('course_name');
    expect(studentsSelectMatch?.[2]).toContain('course_id');

    expect(src).toContain(".from('courses').select('id, course_name').eq('id', student.course_id).maybeSingle()");
    expect(src).toContain('course_name: ctx.courseName');
    expect(src).toContain("sap_module: ctx.courseName || 'SAP'");
  });

  it('preserves authentication, authorization, tenant isolation, and duplicate-transfer guards', () => {
    const src = fs.readFileSync(ROUTE_PATH, 'utf8').replace(/\r\n/g, '\n');

    expect(src).toContain('authenticateApiRequest(req, {');
    expect(src).toContain('authorizeStudentActor(ctx.student, auth.user)');
    expect(src).toContain(".eq('tenant_id', actorTenant)");
    expect(src).toContain('inFlightTransfers.has(studentId)');
    expect(src).toContain('status: 403');
    expect(src).toContain('status: 404');
    expect(src).toContain('status: 409');
  });

  it('marks student with Cleared Final Mock as eligible', () => {
    const modules: Pick<CourseModule, 'id' | 'title'>[] = [
      { id: 'mod-final', title: 'Final Mock' },
    ];
    const interviews = [
      {
        id: 'iv-1',
        module_id: 'mod-final',
        status: 'Cleared',
        score: 90,
        total_score: 90,
        remarks: 'Strong performance',
        interview_date: '2026-12-30T10:00:00.000Z',
        attempt_number: 1,
      },
    ] as ModuleMockInterview[];

    const result = evaluateFinalMockPlacementEligibility({ modules, interviews });
    expect(result.eligible).toBe(true);
    expect(result.alreadyTransferred).toBe(false);
    expect(result.transferStatus).toBe('Eligible');
  });

  it('rejects student when course has no Final Mock module or mock is not completed', () => {
    const noFinalMock = evaluateFinalMockPlacementEligibility({
      modules: [{ id: 'mod-1', title: 'Introduction' }],
      interviews: [],
    });
    expect(noFinalMock.eligible).toBe(false);
    expect(noFinalMock.transferStatus).toBe('Not Eligible');

    const pendingMock = evaluateFinalMockPlacementEligibility({
      modules: [{ id: 'mod-final', title: 'Final Mock' }],
      interviews: [
        {
          id: 'iv-2',
          module_id: 'mod-final',
          status: 'Scheduled',
          attempt_number: 1,
        } as ModuleMockInterview,
      ],
    });
    expect(pendingMock.eligible).toBe(false);
    expect(pendingMock.transferStatus).toBe('Not Eligible');
  });

  it('marks already-transferred student as Transferred and not re-eligible', () => {
    const result = evaluateFinalMockPlacementEligibility({
      modules: [{ id: 'mod-final', title: 'Final Mock' }],
      interviews: [],
      consultantStudentStatus: 'Moved to Placements',
    });
    expect(result.eligible).toBe(false);
    expect(result.alreadyTransferred).toBe(true);
    expect(result.transferStatus).toBe('Transferred');
  });
});
