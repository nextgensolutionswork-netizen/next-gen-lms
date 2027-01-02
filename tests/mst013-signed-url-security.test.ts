import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as signedUrlPost, GET as signedUrlGet } from '@/app/api/storage/signed-url/route';
import { GET as signedGet } from '@/app/api/storage/signed/route';
import { proxy } from '@/proxy';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import * as storageService from '@/lib/services/storage-service';
import { store } from '@/lib/services/data-store';

function makeAuthCookie(user: {
  id: string;
  email: string;
  role: string;
  tenant_id: string;
  is_active?: boolean;
}) {
  const payload = encodeURIComponent(
    JSON.stringify({
      ...user,
      is_active: user.is_active ?? true,
    })
  );
  const sig = generateAuthCookieSignatureSync(payload);
  return `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${sig}`;
}

function postSignedUrl(body: Record<string, unknown>, cookie?: string) {
  return new NextRequest('http://localhost:3000/api/storage/signed-url', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
}

function getSignedUrl(query: string, cookie?: string) {
  return new NextRequest(`http://localhost:3000/api/storage/signed-url${query}`, {
    method: 'GET',
    headers: cookie ? { cookie } : {},
  });
}

describe('MST-013 — Authenticated Signed URL Issuance & Authorization', () => {
  let savedUsers: typeof store.users;

  beforeEach(() => {
    vi.restoreAllMocks();
    savedUsers = [...store.users];
    const now = new Date().toISOString();
    store.users.push(
      { id: 'usr-admin-1', email: 'admin@test.local', full_name: 'Admin 1', role: 'admin', tenant_id: 'default', is_active: true, created_at: now, updated_at: now },
      { id: 'usr-admin-2', email: 'admin2@test.local', full_name: 'Admin 2', role: 'admin', tenant_id: 'default', is_active: true, created_at: now, updated_at: now },
      { id: 'usr-stu-owner', email: 'owner@test.local', full_name: 'Owner', role: 'student', tenant_id: 'default', is_active: true, created_at: now, updated_at: now },
      { id: 'usr-acc-1', email: 'acc@test.local', full_name: 'Acc Alpha', role: 'accountant', tenant_id: 'tenant-alpha', is_active: true, created_at: now, updated_at: now },
      { id: 'usr-inactive-1', email: 'inactive@test.local', full_name: 'Inactive', role: 'admin', tenant_id: 'default', is_active: false, created_at: now, updated_at: now }
    );
  });

  afterEach(() => {
    store.users = savedUsers;
  });

  it('middleware rejects unauthenticated /api/storage/signed-url with 401 while keeping /api/storage/signed reachable', async () => {
    const issueReq = new NextRequest('http://localhost:3000/api/storage/signed-url?bucket=receipts&path=r1.pdf');
    const issueRes = await proxy(issueReq);
    expect(issueRes.status).toBe(401);

    const consumeReq = new NextRequest('http://localhost:3000/api/storage/signed?bucket=receipts&path=r1.pdf');
    const consumeRes = await proxy(consumeReq);
    expect(consumeRes.status).not.toBe(401);
  });

  it('rejects unauthenticated POST and GET /api/storage/signed-url without calling createSignedUrl()', async () => {
    const spy = vi.spyOn(storageService, 'createSignedUrl');

    const postRes = await signedUrlPost(postSignedUrl({ bucket: 'receipts', path: 'REC-001.pdf' }));
    expect(postRes.status).toBe(401);

    const getRes = await signedUrlGet(getSignedUrl('?bucket=receipts&path=REC-001.pdf'));
    expect(getRes.status).toBe(401);

    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects tampered/invalid auth cookie with 401 and no signing side effects', async () => {
    const spy = vi.spyOn(storageService, 'createSignedUrl');
    const req = postSignedUrl(
      { bucket: 'documents', path: 'u1/id.pdf' },
      'next_gen_auth_user=%7B%22id%22%3A%22fake%22%2C%22role%22%3A%22super_admin%22%7D; next_gen_auth_user_sig=bad_sig'
    );
    const res = await signedUrlPost(req);
    expect(res.status).toBe(401);
    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects dedicated-endpoint buckets (payment-proofs, student-photos) and unknown buckets', async () => {
    const spy = vi.spyOn(storageService, 'createSignedUrl');
    const adminCookie = makeAuthCookie({
      id: 'usr-admin-1',
      email: 'admin@test.local',
      role: 'admin',
      tenant_id: 'default',
    });

    const ppRes = await signedUrlPost(postSignedUrl({ bucket: 'payment-proofs', path: 'a/b/c.pdf' }, adminCookie));
    expect(ppRes.status).toBe(403);

    const spRes = await signedUrlPost(postSignedUrl({ bucket: 'student-photos', path: 'a/b.png' }, adminCookie));
    expect(spRes.status).toBe(403);

    const unkGetRes = await signedUrlGet(getSignedUrl('?bucket=nonexistent&path=file.pdf', adminCookie));
    expect(unkGetRes.status).toBe(400);

    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects path traversal, backslashes, and encoded traversal attempts', async () => {
    const spy = vi.spyOn(storageService, 'createSignedUrl');
    const adminCookie = makeAuthCookie({
      id: 'usr-admin-2',
      email: 'admin@test.local',
      role: 'admin',
      tenant_id: 'default',
    });

    for (const badPath of [
      '../secret.pdf',
      'folder/../../secret.pdf',
      'folder\\secret.pdf',
      '%2e%2e%2fsecret.pdf',
      '%252e%252e%252fsecret.pdf',
      'https://evil.example/file.pdf',
    ]) {
      const res = await signedUrlPost(postSignedUrl({ bucket: 'documents', path: badPath }, adminCookie));
      expect(res.status).toBe(400);
    }

    expect(spy).not.toHaveBeenCalled();
  });

  it('enforces object ownership for students and denies cross-owner access', async () => {
    const spy = vi.spyOn(storageService, 'createSignedUrl');
    const stuCookie = makeAuthCookie({
      id: 'usr-stu-owner',
      email: 'owner@test.local',
      role: 'student',
      tenant_id: 'default',
    });

    // Cross-owner denied
    const denyRes = await signedUrlPost(
      postSignedUrl({ bucket: 'resumes', path: 'usr-stu-other/cv.pdf' }, stuCookie)
    );
    expect(denyRes.status).toBe(403);
    expect(spy).not.toHaveBeenCalled();

    // Own object allowed
    const allowRes = await signedUrlPost(
      postSignedUrl({ bucket: 'resumes', path: 'usr-stu-owner/cv.pdf', expiresInSeconds: 999999 }, stuCookie)
    );
    expect(allowRes.status).toBe(200);
    expect(allowRes.headers.get('cache-control')).toBe('private, no-store');
    const body = await allowRes.json();
    expect(body.expiresInSeconds).toBe(3600); // safely bounded
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('allows authorized staff within tenant and blocks cross-tenant path prefix', async () => {
    const staffCookie = makeAuthCookie({
      id: 'usr-acc-1',
      email: 'acc@test.local',
      role: 'accountant',
      tenant_id: 'tenant-alpha',
    });

    const crossRes = await signedUrlPost(
      postSignedUrl({ bucket: 'receipts', path: 'tenant-beta/REC-001.pdf' }, staffCookie)
    );
    expect(crossRes.status).toBe(403);

    const sameRes = await signedUrlPost(
      postSignedUrl({ bucket: 'receipts', path: 'tenant-alpha/REC-001.pdf' }, staffCookie)
    );
    expect(sameRes.status).toBe(200);
    expect(sameRes.headers.get('cache-control')).toBe('private, no-store');
  });

  it('signed consumption endpoint blocks dedicated buckets and path traversal', async () => {
    const exp = Math.floor(Date.now() / 1000) + 300;
    const ppRes = await signedGet(
      new NextRequest(`http://localhost:3000/api/storage/signed?bucket=payment-proofs&path=a.pdf&expires=${exp}&signature=sig`)
    );
    expect(ppRes.status).toBe(403);

    const travRes = await signedGet(
      new NextRequest(`http://localhost:3000/api/storage/signed?bucket=documents&path=%2e%2e%2fsecret.pdf&expires=${exp}&signature=sig`)
    );
    expect(travRes.status).toBe(400);
  });
});
