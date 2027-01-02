import { execSync } from 'child_process';
import fs from 'fs';

// MST-001 CI Security & Data Hygiene Gate
// Fails on newly introduced tracked credentials, .bak files, or unexpected data/*.json snapshots.
// Never prints matched secret values.

const SECRET_PATTERNS = [
  { name: 'supabase_jwt', re: /eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]{20,}/ },
  { name: 'supabase_secret_key', re: /sb_secret_[A-Za-z0-9_-]{16,}/ },
  { name: 'razorpay_live_key', re: /rzp_live_[A-Za-z0-9]{10,}/ },
  { name: 'postgres_uri_with_pw', re: /postgres(?:ql)?:\/\/[^:\s'"]+:[^@\s'"]+@/ },
  { name: 'aws_access_key', re: /AKIA[0-9A-Z]{16}/ },
  { name: 'private_key_block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'hardcoded_sql_crypt_password', re: /crypt\s*\(\s*'[^']+'\s*,\s*gen_salt\s*\(/i },
];

// Temporary Phase 0 containment allowlist (do NOT expand; clear after Phase 1 removal)
const PENDING_MST001_ALLOWLIST = new Set([
  'data/institute_store.json',
  'data/institute_store.backup.20261116_bank_presets.json',
  'lib/services/fee-workflow-service.ts.bak',
  'lib/services/fee-workflow-service.ts.pre-correction.bak',
  'lib/services/payment-workflow-transaction.ts.bak',
]);

// Legacy bank-account-bearing files pending Phase 1 DB parity check & cleanup (NOT in secret allowlist)
const LEGACY_BANK_PRESET_FILES = new Set([
  'lib/constants/bank-accounts.ts',
  'supabase/migrations/20261116_bank_account_presets.sql',
]);

const BANK_NUMBER_PATTERN = /account_number\s*[:=]\s*['"]\d[\d\s]{8,20}['"]/i;

const files = execSync('git ls-files', { encoding: 'utf8' })
  .split(/\r?\n/)
  .filter(Boolean);

const errors = [];

for (const file of files) {
  if (/\.bak$/i.test(file) && !PENDING_MST001_ALLOWLIST.has(file)) {
    errors.push(`Forbidden tracked backup file: ${file}`);
    continue;
  }
  if (/^data\/.*\.json$/i.test(file) && !PENDING_MST001_ALLOWLIST.has(file)) {
    errors.push(`Forbidden tracked data snapshot: ${file}`);
    continue;
  }
  if (PENDING_MST001_ALLOWLIST.has(file)) continue;
  if (/\.(png|jpg|jpeg|webp|gif|pdf|ico|vsix|woff2?)$/i.test(file) || file === 'package-lock.json') continue;

  let content;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.re.test(content)) {
      errors.push(`Potential exposed credential (${pattern.name}) in ${file}`);
    }
  }
  if (!LEGACY_BANK_PRESET_FILES.has(file) && !/^tests\//.test(file) && BANK_NUMBER_PATTERN.test(content)) {
    errors.push(`Potential hardcoded bank account number in ${file}`);
  }
}

if (errors.length > 0) {
  console.error('MST-001 Security & Data Hygiene Check FAILED:');
  for (const e of errors) console.error(' - ' + e);
  process.exit(1);
}

console.log(`MST-001 Security & Data Hygiene Check PASSED (${files.length} tracked files scanned; ${PENDING_MST001_ALLOWLIST.size} legacy files in Phase 0 containment allowlist).`);
