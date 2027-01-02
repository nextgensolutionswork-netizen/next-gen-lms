import { describe, it, expect } from 'vitest';
import { validateFile, uploadFile } from '@/lib/services/storage-service';

describe('MST-016 — Strict MIME & Extension Validation', () => {
  it('rejects disallowed extensions even when a valid MIME type is spoofed', () => {
    expect(validateFile({ name: 'malware.exe', size: 1024, type: 'application/pdf' }, 'documents').valid).toBe(false);
    expect(validateFile({ name: 'payload.html', size: 1024, type: 'image/png' }, 'screenshots').valid).toBe(false);
    expect(validateFile({ name: 'shell.sh', size: 1024, type: 'application/pdf' }, 'resumes').valid).toBe(false);
    expect(validateFile({ name: 'xss.svg', size: 1024, type: 'image/png' }, 'avatars').valid).toBe(false);
    expect(validateFile({ name: 'double.pdf.exe', size: 1024, type: 'application/pdf' }, 'receipts').valid).toBe(false);
  });

  it('rejects disallowed MIME types even when the extension is allowed', () => {
    expect(validateFile({ name: 'doc.pdf', size: 1024, type: 'text/html' }, 'documents').valid).toBe(false);
    expect(validateFile({ name: 'doc.pdf', size: 1024, type: 'application/x-msdownload' }, 'receipts').valid).toBe(false);
    expect(validateFile({ name: 'pic.png', size: 1024, type: 'image/svg+xml' }, 'student-photos').valid).toBe(false);
    expect(validateFile({ name: 'cv.docx', size: 1024, type: 'application/javascript' }, 'resumes').valid).toBe(false);
  });

  it('rejects MIME-to-extension mismatches even when both are individually allowed in the bucket', () => {
    const res = validateFile({ name: 'fake.png', size: 1024, type: 'application/pdf' }, 'documents');
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/does not match/i);

    const res2 = validateFile({ name: 'fake.pdf', size: 1024, type: 'image/jpeg' }, 'receipts');
    expect(res2.valid).toBe(false);
    expect(res2.error).toMatch(/does not match/i);
  });

  it('rejects extensionless files, trailing dots, blank names, null bytes, and empty MIME with bad extension', () => {
    expect(validateFile({ name: 'noextension', size: 1024, type: 'application/pdf' }, 'documents').valid).toBe(false);
    expect(validateFile({ name: 'trailing.', size: 1024, type: 'application/pdf' }, 'documents').valid).toBe(false);
    expect(validateFile({ name: '.pdf', size: 1024, type: 'application/pdf' }, 'documents').valid).toBe(false);
    expect(validateFile({ name: '   ', size: 1024, type: 'application/pdf' }, 'documents').valid).toBe(false);
    expect(validateFile({ name: 'evil.pdf\0.exe', size: 1024, type: 'application/pdf' }, 'documents').valid).toBe(false);
    expect(validateFile({ name: 'script.sh', size: 1024, type: '' }, 'resumes').valid).toBe(false);
  });

  it('rejects invalid sizes (negative, NaN, oversized)', () => {
    expect(validateFile({ name: 'ok.pdf', size: -1, type: 'application/pdf' }, 'receipts').valid).toBe(false);
    expect(validateFile({ name: 'ok.pdf', size: Number.NaN, type: 'application/pdf' }, 'receipts').valid).toBe(false);
    expect(validateFile({ name: 'big.png', size: 3 * 1024 * 1024, type: 'image/png' }, 'student-photos').valid).toBe(false);
  });

  it('accepts valid files including parameterized MIME types and empty MIME with allowed extension', () => {
    expect(validateFile({ name: 'receipt.pdf', size: 2048, type: 'application/pdf; charset=binary' }, 'receipts').valid).toBe(true);
    expect(validateFile({ name: 'photo.JPG', size: 2048, type: 'image/jpeg' }, 'student-photos').valid).toBe(true);
    expect(validateFile({ name: 'proof.webp', size: 2048, type: 'image/webp' }, 'payment-proofs').valid).toBe(true);
    expect(validateFile({ name: 'workbook.xlsx', size: 2048, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, 'assignments').valid).toBe(true);
    expect(validateFile({ name: 'archive.zip', size: 2048, type: '' }, 'assignments').valid).toBe(true);
  });

  it('uploadFile() rejects spoofed extension/MIME before attempting storage upload', async () => {
    await expect(
      uploadFile({
        bucket: 'documents',
        file: Buffer.from('<script>alert(1)</script>'),
        fileName: 'xss.html',
        contentType: 'application/pdf',
      })
    ).rejects.toThrow(/Invalid file format/i);
  });
});
