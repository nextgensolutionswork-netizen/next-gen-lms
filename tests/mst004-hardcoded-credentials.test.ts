import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION_FILES = [
  'supabase/migrations/006_all_role_accounts.sql',
  'supabase/migrations/003_seed_data.sql',
  'supabase/migrations/000_full_schema_rls_and_seed.sql',
];

function collectSqlFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectSqlFiles(full));
    else if (/\.sql$/i.test(entry.name)) results.push(full);
  }
  return results;
}

describe('MST-004 — Removal of Hardcoded Role-Account Credentials', () => {
  it('removes all hardcoded crypt() password literals across all SQL files in supabase/', () => {
    const sqlFiles = collectSqlFiles(path.resolve(process.cwd(), 'supabase'));
    const offenders: string[] = [];

    for (const file of sqlFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (/crypt\s*\(\s*'[^']+'\s*,\s*gen_salt\s*\(/i.test(content)) {
        offenders.push(path.relative(process.cwd(), file));
      }
    }

    expect(offenders, 'No SQL file may contain hardcoded crypt() password literals').toEqual([]);
  });

  it('uses cryptographically random entropy for seeded auth.users passwords and never overwrites existing passwords on conflict', () => {
    for (const relPath of MIGRATION_FILES) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      expect(content, `${relPath} must use gen_random_bytes(32)`).toContain(
        "crypt(encode(gen_random_bytes(32), 'hex'), gen_salt('bf'))"
      );
      expect(content, `${relPath} must not overwrite encrypted_password on conflict`).not.toMatch(
        /encrypted_password\s*=/i
      );
    }
  });

  it('enforces hardcoded_sql_crypt_password check in CI secret scanner', () => {
    const scanner = fs.readFileSync(
      path.resolve(process.cwd(), 'scripts/ci-secret-and-data-check.mjs'),
      'utf8'
    );
    expect(scanner).toContain('hardcoded_sql_crypt_password');
  });
});
