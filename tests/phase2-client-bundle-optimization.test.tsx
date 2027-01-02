import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const root = process.cwd();

describe('Phase 2 — Client Bundle & Lazy Loading Optimization', () => {
  it('dynamically loads heavy modals via next/dynamic on admissions, crm/leads, students, and sap-servers-workspace', () => {
    const admissionsSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/admissions/page.tsx'), 'utf8');
    expect(admissionsSrc).toContain("import dynamic from 'next/dynamic'");
    expect(admissionsSrc).toContain('dynamic(');
    expect(admissionsSrc).toContain("@/components/admissions/new-admission-modal");
    expect(admissionsSrc).toContain('isNewModalOpen && Boolean(urlConvertLead)');

    const crmSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/crm/leads/page.tsx'), 'utf8');
    expect(crmSrc).toContain("import dynamic from 'next/dynamic'");
    expect(crmSrc).toContain("@/components/bulk-import-modal");
    expect(crmSrc).toContain("@/components/admissions/new-admission-modal");
    expect(crmSrc).toContain('{isImportModalOpen && (');
    expect(crmSrc).toContain('{Boolean(convertTargetLead) && (');

    const studentsSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/students/page.tsx'), 'utf8');
    expect(studentsSrc).toContain("import dynamic from 'next/dynamic'");
    expect(studentsSrc).toContain("@/components/bulk-import-modal");
    expect(studentsSrc).toContain('{isImportModalOpen && (');

    const sapSrc = fs.readFileSync(path.join(root, 'components/academics/sap-servers-workspace.tsx'), 'utf8');
    expect(sapSrc).toContain("import dynamic from 'next/dynamic'");
    expect(sapSrc).toContain("@/components/academics/external-sap-server-section");
    expect(sapSrc).toContain('{isExternalModalOpen && (');
  });

  it('dynamically loads secondary tabs and charts on dashboard and student views', () => {
    const dashSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/dashboard/page.tsx'), 'utf8');
    expect(dashSrc).toContain("import dynamic from 'next/dynamic'");
    expect(dashSrc).toContain("@/components/dashboard/course-reconciliation-chart");

    const enhSrc = fs.readFileSync(path.join(root, 'components/dashboard/dashboard-enhancements-section.tsx'), 'utf8');
    expect(enhSrc).toContain("import dynamic from 'next/dynamic'");
    expect(enhSrc).toContain('./dashboard-drilldown-modal');
    expect(enhSrc).toContain('./module-enrollment-pie-chart');
    expect(enhSrc).toContain('{Boolean(activeDrilldown) && (');

    const portalHubSrc = fs.readFileSync(path.join(root, 'components/portal/student-dashboard-hub.tsx'), 'utf8');
    expect(portalHubSrc).toContain("import dynamic from 'next/dynamic'");
    expect(portalHubSrc).toContain("@/components/students/consultant-student-plan-card");
    expect(portalHubSrc).toContain("@/components/students/student-mock-interviews-card");

    const studentDetailSrc = fs.readFileSync(path.join(root, 'app/(dashboard)/students/[id]/page.tsx'), 'utf8');
    expect(studentDetailSrc).toContain("import dynamic from 'next/dynamic'");
    expect(studentDetailSrc).toContain("@/components/accounts/student-fee-statement");
    expect(studentDetailSrc).toContain("@/components/students/student-follow-up-notes-card");
  });
});
