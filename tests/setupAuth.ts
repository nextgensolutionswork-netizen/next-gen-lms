// Test setup to provide AUTH_COOKIE_SECRET and NODE_ENV for all tests
// Ensure local developer .env.local Supabase credentials do not trigger production-mode seed wiping in Vitest.
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
Object.assign(process.env, {
  NODE_ENV: 'test',
  AUTH_COOKIE_SECRET: 'test-secret-123',
  STORAGE_SIGNING_SECRET:
    process.env.STORAGE_SIGNING_SECRET ||
    'vitest-synthetic-storage-signing-secret-only-not-for-prod-0123456789',
});
console.log('setupAuth: setting AUTH_COOKIE_SECRET');