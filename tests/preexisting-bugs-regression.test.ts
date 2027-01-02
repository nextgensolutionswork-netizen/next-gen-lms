import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Pre-existing defect regression guards (BUG-001, BUG-002, BUG-003)', () => {
  it('BUG-001: courses/page.tsx resets Add New SAP Course modal state on open, close, and cancel', () => {
    const src = readSource('app/(dashboard)/academics/courses/page.tsx');

    expect(src).toContain('const resetAddCourseForm = () => {');
    expect(src).toContain("setCourseName('');");
    expect(src).toContain("setCourseCode('');");
    expect(src).toContain("setDescription('');");
    expect(src).toContain('setDurationWeeks(10);');
    expect(src).toContain("setCategory('SAP Functional');");
    expect(src).toContain('setPrice(45000);');
    expect(src).toContain("setSyllabusUrl('');");

    expect(src).toContain('const openAddCourseModal = () => {\n    resetAddCourseForm();');
    expect(src).toContain('const closeAddCourseModal = () => {\n    setIsAddCourseModal(false);\n    resetAddCourseForm();\n  };');
    expect(src).toContain('onClose={closeAddCourseModal}');
    expect(src).toContain('onClick={closeAddCourseModal}');
  });

  it('BUG-002: accounts/fees/page.tsx initializes feeAccounts deterministically without reading store during SSR/hydration', () => {
    const src = readSource('app/(dashboard)/accounts/fees/page.tsx');

    expect(src).toContain('React.useState<StudentFeeAccount[]>([])');
    expect(src).not.toContain('return store.feeAccounts || [];');
    expect(src).not.toContain('suppressHydrationWarning');
    expect(src).toContain('const totalOutstanding = isLoading');
    expect(src).toContain('const totalCollected = isLoading');
    expect(src).toContain('const activeCount = isLoading ? 0 : (store.feeAccounts || []).length;');
    expect(src).toContain('hasHydratedUrlRef.current = true;\n      setSearch(initialSearch);');
  });

  it('BUG-003: support/page.tsx avoids SSR/client hydration mismatches without suppressHydrationWarning', () => {
    const src = readSource('app/(dashboard)/support/page.tsx');

    expect(src).toContain('React.useSyncExternalStore(');
    expect(src).toContain('const [doubts, setDoubts] = React.useState<StudentDoubt[]>([]);');
    expect(src).toContain('const [selectedDoubt, setSelectedDoubt] = React.useState<StudentDoubt | null>(null);');
    expect(src).not.toContain('React.useState<StudentDoubt[]>(store.doubts || [])');
    expect(src).not.toContain('suppressHydrationWarning');
    expect(src).toContain('if (!isHydrated) return [];');
    expect(src).toContain('}, [isHydrated, role, user]);');
    expect(src).toContain('isHydrated');
  });
});
