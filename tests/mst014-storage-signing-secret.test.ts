import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  createSignedUrl,
  verifySignedUrlToken,
  getStorageSigningSecret,
  isStorageSigningConfigured,
} from '@/lib/services/storage-service';
import { GET as signedGet } from '@/app/api/storage/signed/route';

const TEST_SECRET_A = crypto.randomBytes(32).toString('hex');
const TEST_SECRET_B = crypto.randomBytes(32).toString('hex');
const FORMER_FALLBACK = ['erp_lms', 'secure_storage_token', '2026'].join('_');

describe('MST-014 — Fail-Closed Storage Signing Secret & Signature Hardening', () => {
  let originalSecret: string | undefined;
  let originalNodeEnv: string | undefined;

  beforeEach(() => {
    originalSecret = process.env.STORAGE_SIGNING_SECRET;
    originalNodeEnv = process.env.NODE_ENV;
    process.env.STORAGE_SIGNING_SECRET = TEST_SECRET_A;
  });

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.STORAGE_SIGNING_SECRET;
    else process.env.STORAGE_SIGNING_SECRET = originalSecret;
    if (originalNodeEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
    else (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
  });

  it('removes hardcoded fallback from storage-service.ts and tests/storage.test.ts', () => {
    const svc = fs.readFileSync(path.join(process.cwd(), 'lib/services/storage-service.ts'), 'utf8');
    const storageTest = fs.readFileSync(path.join(process.cwd(), 'tests/storage.test.ts'), 'utf8');
    expect(svc).not.toContain("process.env.STORAGE_SIGNING_SECRET || '");
    expect(storageTest).not.toContain("process.env.STORAGE_SIGNING_SECRET || '");
    expect(svc).toContain('crypto.timingSafeEqual');
  });

  it('fails closed when STORAGE_SIGNING_SECRET is missing, empty, whitespace, weak, placeholder, or former fallback', async () => {
    const badValues: Array<string | undefined> = [
      undefined,
      '',
      '   ',
      'short-secret',
      'changeme',
      'placeholder',
      'your-secret-here',
      FORMER_FALLBACK,
    ];

    const validExp = Math.floor(Date.now() / 1000) + 300;
    const validSig = crypto
      .createHmac('sha256', TEST_SECRET_A)
      .update(`resumes:u1/cv.pdf:${validExp}`)
      .digest('hex');

    for (const val of badValues) {
      if (val === undefined) delete process.env.STORAGE_SIGNING_SECRET;
      else process.env.STORAGE_SIGNING_SECRET = val;

      expect(isStorageSigningConfigured()).toBe(false);
      expect(() => getStorageSigningSecret()).toThrow(/not securely configured/i);
      await expect(createSignedUrl('resumes', 'u1/cv.pdf', 300)).rejects.toThrow(/not securely configured/i);
      expect(verifySignedUrlToken('resumes', 'u1/cv.pdf', validExp, validSig)).toBe(false);

      const res = await signedGet(
        new NextRequest(
          `http://localhost:3000/api/storage/signed?bucket=resumes&path=u1/cv.pdf&expires=${validExp}&signature=${validSig}`
        )
      );
      expect(res.status).toBe(503);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.error).not.toContain(FORMER_FALLBACK);
    }
  });

  it('rejects missing secret in production environment without fallback', async () => {
    delete process.env.STORAGE_SIGNING_SECRET;
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    await expect(createSignedUrl('documents', 'u1/id.pdf', 300)).rejects.toThrow(/not securely configured/i);
  });

  it('accepts valid HMAC-SHA256 signatures and rejects former fallback, wrong secret, forged, and malformed signatures', async () => {
    const res = await createSignedUrl('resumes', 'u1/cv.pdf', 300);
    const url = new URL(res.signedUrl, 'http://localhost:3000');
    const expires = Number(url.searchParams.get('expires'));
    const sig = url.searchParams.get('signature')!;

    expect(verifySignedUrlToken('resumes', 'u1/cv.pdf', expires, sig)).toBe(true);

    // Signature generated with former hardcoded fallback must fail
    const fallbackSig = crypto
      .createHmac('sha256', FORMER_FALLBACK)
      .update(`resumes:u1/cv.pdf:${expires}`)
      .digest('hex');
    expect(verifySignedUrlToken('resumes', 'u1/cv.pdf', expires, fallbackSig)).toBe(false);

    // Signature generated with different secret must fail
    const wrongSig = crypto
      .createHmac('sha256', TEST_SECRET_B)
      .update(`resumes:u1/cv.pdf:${expires}`)
      .digest('hex');
    expect(verifySignedUrlToken('resumes', 'u1/cv.pdf', expires, wrongSig)).toBe(false);

    // Malformed / non-hex / short signatures must fail safely
    expect(verifySignedUrlToken('resumes', 'u1/cv.pdf', expires, 'not-hex')).toBe(false);
    expect(verifySignedUrlToken('resumes', 'u1/cv.pdf', expires, 'abcd')).toBe(false);
    expect(verifySignedUrlToken('resumes', 'u1/cv.pdf', expires, 'z'.repeat(64))).toBe(false);
  });

  it('rejects bucket substitution, path substitution, expiration manipulation, and secret rotation', async () => {
    const res = await createSignedUrl('resumes', 'u1/cv.pdf', 300);
    const url = new URL(res.signedUrl, 'http://localhost:3000');
    const expires = Number(url.searchParams.get('expires'));
    const sig = url.searchParams.get('signature')!;

    expect(verifySignedUrlToken('documents', 'u1/cv.pdf', expires, sig)).toBe(false);
    expect(verifySignedUrlToken('resumes', 'u2/cv.pdf', expires, sig)).toBe(false);
    expect(verifySignedUrlToken('resumes', 'u1/cv.pdf', expires + 10, sig)).toBe(false);

    // Secret rotation immediately invalidates previously issued custom signed URLs
    process.env.STORAGE_SIGNING_SECRET = TEST_SECRET_B;
    expect(verifySignedUrlToken('resumes', 'u1/cv.pdf', expires, sig)).toBe(false);
  });

  it('rejects duplicate query parameters and non-numeric expiration on GET /api/storage/signed', async () => {
    const exp = Math.floor(Date.now() / 1000) + 300;
    const sig = 'a'.repeat(64);

    const dupRes = await signedGet(
      new NextRequest(
        `http://localhost:3000/api/storage/signed?bucket=resumes&bucket=documents&path=u1/cv.pdf&expires=${exp}&signature=${sig}`
      )
    );
    expect(dupRes.status).toBe(400);

    const badExpRes = await signedGet(
      new NextRequest(
        `http://localhost:3000/api/storage/signed?bucket=resumes&path=u1/cv.pdf&expires=${exp}abc&signature=${sig}`
      )
    );
    expect(badExpRes.status).toBe(400);
  });

  it('rejects zero, negative, or non-finite expiration in createSignedUrl()', async () => {
    await expect(createSignedUrl('resumes', 'u1/cv.pdf', 0)).rejects.toThrow(/expiration/i);
    await expect(createSignedUrl('resumes', 'u1/cv.pdf', -10)).rejects.toThrow(/expiration/i);
    await expect(createSignedUrl('resumes', 'u1/cv.pdf', Number.NaN)).rejects.toThrow(/expiration/i);
  });
});
