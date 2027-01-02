import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { DEFAULT_STUDENT_TEMP_PASSWORD } from '@/lib/services/notification-service';

describe('OBS-MST030-02 — Shared Default Student Temporary Password Removal', () => {
  it('retires DEFAULT_STUDENT_TEMP_PASSWORD to an empty deprecated sentinel', () => {
    expect(DEFAULT_STUDENT_TEMP_PASSWORD).toBe('');
    const notifSrc = readFileSync(
      path.resolve(process.cwd(), 'lib/services/notification-service.ts'),
      'utf8'
    );
    expect(notifSrc).not.toContain("Nextgen@123");
  });

  it('removes allowDefaultStudentPassword and shared password provisioning from onboarding-service.ts', () => {
    const onbSrc = readFileSync(
      path.resolve(process.cwd(), 'lib/services/onboarding-service.ts'),
      'utf8'
    );
    expect(onbSrc).not.toContain('allowDefaultStudentPassword');
    expect(onbSrc).not.toContain('DEFAULT_STUDENT_TEMP_PASSWORD');
    expect(onbSrc).not.toContain('ENABLE_DEFAULT_STUDENT_PASSWORD');
    expect(onbSrc).not.toContain('Nextgen@123');
    expect(onbSrc).toContain('generateTemporaryPassword()');
    expect(onbSrc).toContain('must_change_password: true');
    expect(onbSrc).toContain('const provisionedDefaultPassword: string | undefined = undefined;');
  });
});
