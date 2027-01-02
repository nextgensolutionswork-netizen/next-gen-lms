import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolveOwnStudent } from '@/lib/auth/student-ownership';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { getCurrentUser, setActiveUser, setActiveRole } from '@/lib/services/auth-service';
import { resolveUserProfile } from '@/lib/supabase/rls';
import { store } from '@/lib/services/data-store';
import type { Student, UserProfile } from '@/types';

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

describe('OBS-AUTH-002 — Repository-Wide Identity Resolution Remediation', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];
  let savedStudents: Student[];
  let savedAdmissions: typeof store.admissions;

  const stuLinkedA: Student = {
    id: 'obs2-stu-a',
    user_id: 'obs2-usr-a',
    email: 'shared@obs2.local',
    tenant_id: 'tenant-alpha',
  } as unknown as Student;

  const stuOtherLinkedSameEmail: Student = {
    id: 'obs2-stu-other',
    user_id: 'obs2-usr-other',
    email: 'shared@obs2.local',
    tenant_id: 'tenant-alpha',
  } as unknown as Student;

  const stuCrossTenant: Student = {
    id: 'obs2-stu-b',
    user_id: 'obs2-usr-a',
    email: 'shared@obs2.local',
    tenant_id: 'tenant-beta',
  } as unknown as Student;

  const stuUnlinked: Student = {
    id: 'obs2-stu-unlinked',
    user_id: '',
    email: '  Legacy@OBS2.local ',
    tenant_id: 'tenant-alpha',
  } as unknown as Student;

  beforeEach(() => {
    vi.restoreAllMocks();
    savedUsers = [...store.users];
    savedStudents = [...store.students];
    savedAdmissions = [...store.admissions];
  });

  afterEach(() => {
    store.users = savedUsers;
    store.students = savedStudents;
    store.admissions = savedAdmissions;
  });

  describe('Phase 3: resolveOwnStudent() matrix', () => {
    it('prioritizes authoritative user_id regardless of array ordering and enforces tenant boundary', () => {
      const actor = { id: 'obs2-usr-a', email: 'shared@obs2.local', tenant_id: 'tenant-alpha' };
      expect(resolveOwnStudent([stuOtherLinkedSameEmail, stuCrossTenant, stuLinkedA], actor)?.id).toBe('obs2-stu-a');
      expect(resolveOwnStudent([stuLinkedA, stuCrossTenant, stuOtherLinkedSameEmail], actor)?.id).toBe('obs2-stu-a');
      expect(
        resolveOwnStudent([stuLinkedA, stuCrossTenant], { ...actor, tenant_id: 'tenant-beta' })?.id
      ).toBe('obs2-stu-b');
    });

    it('rejects duplicate authoritative user_id matches (fail closed)', () => {
      const dup = { ...stuLinkedA, id: 'obs2-stu-a-dup' } as unknown as Student;
      expect(
        resolveOwnStudent([stuLinkedA, dup], { id: 'obs2-usr-a', tenant_id: 'tenant-alpha' })
      ).toBeUndefined();
    });

    it('never matches a student record linked to a different user_id via email', () => {
      expect(
        resolveOwnStudent([stuOtherLinkedSameEmail], {
          id: 'obs2-usr-impostor',
          email: 'shared@obs2.local',
          tenant_id: 'tenant-alpha',
        })
      ).toBeUndefined();
    });

    it('permits legacy email fallback only when unlinked (!user_id) and unique in tenant', () => {
      expect(
        resolveOwnStudent([stuUnlinked], {
          id: 'obs2-usr-legacy',
          email: 'legacy@obs2.local',
          tenant_id: 'tenant-alpha',
        })?.id
      ).toBe('obs2-stu-unlinked');

      const dupUnlinked = { ...stuUnlinked, id: 'obs2-stu-unlinked-2' } as unknown as Student;
      expect(
        resolveOwnStudent([stuUnlinked, dupUnlinked], {
          id: 'obs2-usr-legacy',
          email: 'legacy@obs2.local',
          tenant_id: 'tenant-alpha',
        })
      ).toBeUndefined();
    });

    it('verifies all 10 Phase 3 files adopt resolveOwnStudent()', () => {
      const files = [
        'app/api/invoices/[id]/route.ts',
        'app/api/invoices/[id]/pdf/route.ts',
        'app/api/receipts/[id]/pdf/route.ts',
        'app/api/placement/applications/route.ts',
        'app/api/placement/enrollments/route.ts',
        'app/api/academics/mock-interviews/route.ts',
        'lib/services/placement-service.ts',
        'lib/services/student-revoke-rejoin-service.ts',
        'lib/auth/rbac.ts',
        'app/api/storage/signed-url/route.ts',
      ];
      for (const file of files) {
        expect(read(file)).toContain('resolveOwnStudent');
      }
    });
  });

  describe('Phase 1: app/api/students/[id]/route.ts', () => {
    it('removes unsafe .or() interpolation and enforces tenant-scoped parameterized equality lookups', () => {
      const src = read('app/api/students/[id]/route.ts');
      expect(src).not.toContain('student_code.ilike.${targetId}');
      expect(src).not.toContain('email.ilike.${targetId}');
      expect(src).toContain('isSafeCode = /^[a-z0-9._-]{1,64}$/i');
      expect(src).toContain("applyTenantScope");
    });
  });

  describe('Phase 2: lib/services/admission-service.ts', () => {
    it('rejects unknown, empty, duplicate, and inactive admission actors without creating records', async () => {
      const admin: UserProfile = {
        id: 'obs2-admin-1',
        email: 'admin@obs2.local',
        full_name: 'Admin',
        role: 'admin',
        tenant_id: 'tenant-alpha',
        is_active: true,
        created_at: now,
        updated_at: now,
      };
      const inactive: UserProfile = { ...admin, id: 'obs2-inactive-1', is_active: false };
      store.users = [admin, inactive];
      const beforeCount = store.admissions.length;

      await expect(createAdmissionWorkflow({} as any, 'obs2-unknown')).rejects.toThrow(/Unauthorized/i);
      await expect(createAdmissionWorkflow({} as any, '')).rejects.toThrow(/Unauthorized/i);
      await expect(createAdmissionWorkflow({} as any, inactive.id)).rejects.toThrow(/Unauthorized/i);

      // Duplicate authoritative ID must fail closed
      store.users = [admin, { ...admin }];
      await expect(createAdmissionWorkflow({} as any, admin.id)).rejects.toThrow(/Unauthorized/i);

      expect(store.admissions.length).toBe(beforeCount);
    });
  });

  describe('Phase 4: lib/services/auth-service.ts', () => {
    it('fails closed instead of falling back to store.users[0] / super_admin', async () => {
      store.users = [
        {
          id: 'obs2-first-super',
          email: 'super@obs2.local',
          full_name: 'Super',
          role: 'super_admin',
          tenant_id: 'default',
          is_active: true,
          created_at: now,
          updated_at: now,
        },
        {
          id: 'obs2-inactive-trainer',
          email: 'trainer@obs2.local',
          full_name: 'Trainer',
          role: 'trainer',
          tenant_id: 'default',
          is_active: false,
          created_at: now,
          updated_at: now,
        },
      ];

      await expect(setActiveUser('obs2-missing')).rejects.toThrow(/Unauthorized/i);
      await expect(setActiveUser('obs2-inactive-trainer')).rejects.toThrow(/Unauthorized/i);
      await expect(setActiveRole('accountant')).rejects.toThrow(/Unauthorized/i);

      store.users = [];
      await expect(getCurrentUser()).rejects.toThrow(/Unauthorized/i);
    });
  });

  describe('Phase 5: remaining approved occurrences', () => {
    it('rls.ts resolves authoritative ID ahead of earlier email collision and rejects duplicate IDs', () => {
      const first: UserProfile = {
        id: 'obs2-rls-admin',
        email: 'dup@obs2.local',
        full_name: 'First',
        role: 'admin',
        is_active: true,
        created_at: now,
        updated_at: now,
      };
      const second: UserProfile = {
        id: 'obs2-rls-stu',
        email: 'dup@obs2.local',
        full_name: 'Second',
        role: 'student',
        is_active: true,
        created_at: now,
        updated_at: now,
      };
      store.users = [first, second];
      expect(resolveUserProfile('obs2-rls-stu')?.id).toBe('obs2-rls-stu');

      store.users = [first, { ...first }];
      expect(resolveUserProfile('obs2-rls-admin')).toBeNull();
    });

    it('removes email.eq widening in students/admissions GET routes and students[0] in academics UI', () => {
      expect(read('app/api/students/route.ts')).not.toContain('email.eq.${safeEmail}');
      expect(read('app/api/admissions/route.ts')).not.toContain('email.eq.${safeEmail}');
      expect(read('app/api/audit-logs/route.ts')).toContain('resolveLocalUserIdentity');
      expect(read('app/(dashboard)/academics/assessments/page.tsx')).not.toContain('|| store.students[0];');
      expect(read('app/(dashboard)/academics/assignments/page.tsx')).not.toContain('|| store.students[0];');
      expect(read('app/(dashboard)/academics/schedule/page.tsx')).toContain('!s.user_id && s.email');
    });
  });
});
