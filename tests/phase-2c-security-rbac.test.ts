import { describe, it, expect } from 'vitest';
import { hasPermission } from '@/lib/auth/rbac';
import type { UserProfile, UserRole } from '@/types';

function makeUser(role: UserRole, overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: `usr-2c-${role}`,
    email: `${role}@next-gen.test`,
    full_name: `Test ${role}`,
    role,
    is_active: true,
    tenant_id: 'default',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('Phase 2C — Security, RBAC & Access Control Hardening', () => {
  it('grants counsellor_lead staff leave and read-only holiday permissions without write access', () => {
    const lead = makeUser('counsellor_lead');
    expect(hasPermission(lead, 'holidays:read')).toBe(true);
    expect(hasPermission(lead, 'holidays:write')).toBe(false);
    expect(hasPermission(lead, 'leaves:apply')).toBe(true);
    expect(hasPermission(lead, 'leaves:read_own')).toBe(true);
    expect(hasPermission(lead, 'leaves:cancel_own')).toBe(true);
    expect(hasPermission(lead, 'leaves:approve')).toBe(false);
  });

  it('denies all holiday and staff leave permissions to students', () => {
    const student = makeUser('student');
    expect(hasPermission(student, 'holidays:read')).toBe(false);
    expect(hasPermission(student, 'holidays:write')).toBe(false);
    expect(hasPermission(student, 'leaves:apply')).toBe(false);
    expect(hasPermission(student, 'leaves:read_own')).toBe(false);
  });

  it('restricts holidays:write strictly to super_admin', () => {
    const nonSuperRoles: UserRole[] = [
      'admin',
      'counsellor',
      'counsellor_lead',
      'accountant',
      'trainer',
      'placement_coordinator',
      'support',
      'onboarding_team',
      'consultant',
      'student',
    ];
    expect(hasPermission(makeUser('super_admin'), 'holidays:write')).toBe(true);
    for (const role of nonSuperRoles) {
      expect(hasPermission(makeUser(role), 'holidays:write')).toBe(false);
    }
  });

  it('denies all permissions to inactive users', () => {
    const disabledAdmin = makeUser('super_admin', { is_active: false });
    expect(hasPermission(disabledAdmin, 'audit:read')).toBe(false);
    expect(hasPermission(disabledAdmin, 'holidays:write')).toBe(false);
    expect(hasPermission(disabledAdmin, 'payments:create')).toBe(false);
  });

  it('does not grant admin consultant self-service timesheet write permissions', () => {
    const admin = makeUser('admin');
    expect(hasPermission(admin, 'timesheet:read_team')).toBe(true);
    expect(hasPermission(admin, 'timesheet:approve')).toBe(true);
    expect(hasPermission(admin, 'timesheet:read_own')).toBe(false);
    expect(hasPermission(admin, 'timesheet:write_own')).toBe(false);
  });
});
