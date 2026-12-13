import { mkdtempSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

// Persistence tests and debounced service writes must never touch the running LMS.
// Start with an empty isolated directory so InstituteDataStore uses its deterministic seed fixtures
// rather than a local dev snapshot in data/institute_store.json.
const testDirectory = mkdtempSync(path.join(tmpdir(), 'lms-test-storage-'));
process.env.LMS_TEST_STORAGE_DIR = testDirectory;

afterAll(async () => {
  // Allow the adapter's 200ms debounced saves to finish before removing its fixture.
  await new Promise((resolve) => setTimeout(resolve, 300));
  if (!existsSync(testDirectory)) return;
  const resolved = realpathSync(testDirectory);
  const temporaryRoot = realpathSync(tmpdir());
  if (path.dirname(resolved).toLowerCase() === temporaryRoot.toLowerCase() && path.basename(resolved).startsWith('lms-test-storage-')) rmSync(resolved, { recursive: true });
});
