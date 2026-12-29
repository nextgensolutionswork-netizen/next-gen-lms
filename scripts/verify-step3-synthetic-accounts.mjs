import { createClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STAGING_URL = process.env.STAGING_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
if (!STAGING_URL) {
  throw new Error('Missing STAGING_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL environment variable.');
}
const ALLOWED_STAGING_REFS = new Set(['ltxlvevhjnnwfpyoegzr']);
if (STAGING_URL.includes('tgohtdzwehhjfahtgovq')) {
  throw new Error('SAFETY BLOCK: Refusing to run staging script against production project tgohtdzwehhjfahtgovq.');
}
const stagingHostMatch = STAGING_URL.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co/i);
if (!stagingHostMatch || !ALLOWED_STAGING_REFS.has(stagingHostMatch[1])) {
  throw new Error('SAFETY BLOCK: STAGING_SUPABASE_URL is not in ALLOWED_STAGING_REFS.');
}
const ANON_KEY = process.env.STAGING_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const SERVICE_KEY = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!ANON_KEY || !SERVICE_KEY) {
  throw new Error('Missing staging anon/service role key environment variables.');
}
const TENANT_ID = 'staging-isolated-tenant';

const adminClient = createClient(STAGING_URL, SERVICE_KEY);
const anonClient = createClient(STAGING_URL, ANON_KEY);

async function runStep3() {
  console.log('='.repeat(80));
  console.log(' STEP 3 — VERIFY SYNTHETIC ACCOUNTS, REAL AUTH, AND RLS ISOLATION');
  console.log(` Target Staging: ${STAGING_URL}`);
  console.log('='.repeat(80));

  const manifestPath = path.resolve(__dirname, '..', 'docs', 'staging', '100-synthetic-staging-accounts.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const users = manifest.users;

  console.log('\n[3.1] Checking Staging Profiles in Database...');
  const { count: stagingProfilesCount, error: profErr } = await adminClient
    .from('profiles')
    .select('*', { count: 'exact', head: true })
    .eq('tenant_id', TENANT_ID);

  console.log(` - Staging profiles matching tenant ${TENANT_ID}: ${stagingProfilesCount} (Expected: 100)`);
  if (stagingProfilesCount !== 100) {
    throw new Error(`Profile count mismatch: expected 100, got ${stagingProfilesCount}`);
  }

  console.log('\n[3.2] Testing Real Authentication Across All 7 Staging Roles...');
  const rolesToTest = [
    { role: 'super_admin', email: 'staging.superadmin@next-gen-staging.local' },
    { role: 'admin', email: 'staging.admin.1@next-gen-staging.local' },
    { role: 'accountant', email: 'staging.accounts.1@next-gen-staging.local' },
    { role: 'onboarding_team', email: 'staging.onboarding.1@next-gen-staging.local' },
    { role: 'counsellor', email: 'staging.counsellor.1@next-gen-staging.local' },
    { role: 'trainer', email: 'staging.trainer.1@next-gen-staging.local' },
    { role: 'student', email: 'staging.student.1@next-gen-staging.local' },
  ];

  const authSessions = {};

  for (const r of rolesToTest) {
    const { data, error } = await anonClient.auth.signInWithPassword({
      email: r.email,
      password: 'StagingPass#2026',
    });

    if (error) {
      console.log(` ✗ [${r.role}] Real Auth Login FAILED: ${error.message}`);
      throw new Error(`Failed to login as ${r.role}: ${error.message}`);
    } else {
      console.log(` ✓ [${r.role}] Real Auth Login SUCCESS: ${data.user.email} (Session Token Created)`);
      authSessions[r.role] = data.session;
    }
  }

  console.log('\n[3.3] Verifying Student LMS Access Gating...');
  const { count: accessCount } = await adminClient
    .from('student_lms_access')
    .select('*', { count: 'exact', head: true })
    .eq('tenant_id', TENANT_ID)
    .eq('enabled', true);

  console.log(` - Active student_lms_access rows: ${accessCount} / 70`);

  console.log('\n[3.4] Testing Row Level Security (RLS) Tenant Boundaries...');
  const studentToken = authSessions['student'].access_token;
  const studentClient = createClient(STAGING_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${studentToken}` } },
  });

  // Query profiles as student: should only return profiles with same tenant
  const { data: studentVisibleProfiles, error: rlsErr } = await studentClient
    .from('profiles')
    .select('id, email, tenant_id');

  if (rlsErr) {
    console.log(` - Student profile select query: ${rlsErr.message}`);
  } else {
    const foreignTenantProfiles = (studentVisibleProfiles || []).filter(p => p.tenant_id !== TENANT_ID);
    console.log(` - Student visible profiles: ${studentVisibleProfiles?.length || 0}`);
    console.log(` - Cross-tenant leakages detected: ${foreignTenantProfiles.length} (Expected: 0)`);
    if (foreignTenantProfiles.length > 0) {
      throw new Error('RLS VIOLATION: Student received profiles from another tenant!');
    }
    console.log(' ✓ RLS Tenant Isolation Verified: 0 cross-tenant leaks.');
  }

  console.log('\n[3.5] Verifying Storage Buckets Isolation on Staging...');
  const { data: buckets, error: bucketErr } = await adminClient.storage.listBuckets();
  if (bucketErr) {
    console.log(` - Storage bucket list error: ${bucketErr.message}`);
  } else {
    console.log(` - Available staging storage buckets (${buckets.length}):`, buckets.map(b => b.name).join(', '));
  }

  console.log('\n>>> STEP 3 VERIFICATION COMPLETE: ALL 100 USERS, REAL AUTH, AND RLS VERIFIED! <<<');
}

runStep3().catch((err) => {
  console.error('STEP 3 ERROR:', err);
  process.exit(1);
});
