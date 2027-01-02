import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { generatePasswordResetLink } from '@/lib/services/auth-service';
import { store } from '@/lib/services/data-store';
import type { UserProfile } from '@/types';

describe('OBS-MST030-01 — Password Reset Token Security', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];

  const userA: UserProfile = {
    id: 'obs030-user-a',
    email: 'user-a@obs030.local',
    full_name: 'User A',
    role: 'counsellor',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  beforeEach(() => {
    savedUsers = [...store.users];
    store.users = [userA];
  });

  afterEach(() => {
    store.users = savedUsers;
  });

  it('uses CSPRNG (not Math.random) and allowlisted origins in auth-service.ts', () => {
    const src = readFileSync(
      path.resolve(process.cwd(), 'lib/services/auth-service.ts'),
      'utf8'
    );
    expect(src).not.toContain('Math.random()');
    expect(src).toContain('getRandomValues');
    expect(src).toContain('TRUSTED_RESET_ORIGINS');

    const uiSrc = readFileSync(
      path.resolve(process.cwd(), 'app/(dashboard)/users/page.tsx'),
      'utf8'
    );
    expect(uiSrc).not.toContain('generatePasswordResetLink');
    expect(uiSrc).not.toContain('TempPass@');
    expect(uiSrc).not.toMatch(/rst_\$\{Date\.now\(\)\}_\$\{Math\.random/);
    expect(uiSrc).toContain('getRandomValues');
  });

  it('generates unique 256-bit URL-safe CSPRNG reset tokens on trusted origins', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const res = await generatePasswordResetLink(userA.id);
      expect(res).not.toBeNull();
      const token = res!.resetToken;
      expect(token).toMatch(/^rst_[A-Za-z0-9_-]{43}$/); // 32 bytes base64url = 43 chars
      expect(res!.resetLink.startsWith('https://lms.next-generpsolutions.com/login?reset_token=')).toBe(true);
      seen.add(token);
    }
    expect(seen.size).toBe(100);
  });

  it('returns null for unknown user IDs', async () => {
    const res = await generatePasswordResetLink('non-existent-id');
    expect(res).toBeNull();
  });
});
