import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
const mocks = vi.hoisted(() => ({ access: vi.fn(), client: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: (...args: unknown[]) => {
  mocks.client(...args);
  return {
    auth: { getUser: async () => ({ data: { user: { id: 'synthetic-student', email: 'student@example.test' } }, error: null }) },
    from: (table: string) => ({ select: () => ({ eq: () => ({ maybeSingle: table === 'profiles'
      ? async () => ({ data: { role: 'student', is_active: true }, error: null }) : mocks.access }) }) }),
  };
} }));
import { proxy as middleware } from '@/proxy';
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://isolated.example.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'synthetic-anon');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'must-never-be-used');
  mocks.client.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

it('permits verified active students on /portal even before LMS conference access is enabled', async () => {
  mocks.access.mockResolvedValue({ data: null, error: null });
  expect((await middleware(new NextRequest('http://localhost/portal'))).status).toBe(200);
});
it('permits verified active students on /api/conference only with explicitly enabled LMS access', async () => {
  mocks.access.mockResolvedValue({ data: { enabled: true }, error: null });
  expect((await middleware(new NextRequest('http://localhost/api/conference'))).status).toBe(200);
  expect(mocks.client.mock.calls.every(args => args[1] === 'synthetic-anon')).toBe(true);
});
it.each([null, { enabled: false }])('keeps missing or disabled LMS access blocked on /api/conference: %s', async data => {
  mocks.access.mockResolvedValue({ data, error: null });
  const response = await middleware(new NextRequest('http://localhost/api/conference'));
  expect(response.status).toBe(403);
});
it('denies /api/conference when LMS access verification errors', async () => {
  mocks.access.mockResolvedValue({ data: null, error: { message: 'private database diagnostic' } });
  const response = await middleware(new NextRequest('http://localhost/api/conference'));
  expect(response.status).toBe(403);
  const body = await response.text();
  expect(body).not.toContain('private');
});
