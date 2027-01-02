import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as getCertificatePdf } from '@/app/api/certificates/[id]/pdf/route';
import { isCertificateInvalidated } from '@/lib/services/certificate-service';
import { store } from '@/lib/services/data-store';
import type { Certificate } from '@/types';

describe('MST-020 — Public Certificate Lookup & Revocation Caching', () => {
  let savedCerts: Certificate[];

  const validCert: Certificate = {
    id: 'mst020-cert-uuid-1',
    certificate_id: 'NG-MST020-001',
    student_id: 'mst020-secret-student-id',
    student_name: 'Synthetic Learner',
    course_id: 'mst020-course-1',
    course_name: 'SAP FICO Mastery',
    grade: 'A+ (Distinction)',
    issue_date: '2026-12-01',
    completion_date: '2026-12-01',
    verification_url: 'http://localhost:3000/certificate/verify/NG-MST020-001',
    is_valid: true,
    status: 'Issued',
    created_at: '2026-12-01T00:00:00.000Z',
  } as Certificate;

  beforeEach(() => {
    vi.restoreAllMocks();
    savedCerts = [...(store.certificates || [])];
    vi.spyOn(store, 'hydrateFromDisk').mockReturnValue(false);
    store.certificates = [{ ...validCert }];
  });

  afterEach(() => {
    store.certificates = savedCerts;
  });

  it('serves valid certificate PDF with strict no-store headers and nosniff', async () => {
    const req = new NextRequest('http://localhost:3000/api/certificates/NG-MST020-001/pdf');
    const res = await getCertificatePdf(req, { params: Promise.resolve({ id: 'NG-MST020-001' }) });

    expect(res.status).toBe(200);
    expect(store.hydrateFromDisk).toHaveBeenCalledTimes(1);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('cache-control')).toBe('no-store, no-cache, must-revalidate, max-age=0');
    expect(res.headers.get('pragma')).toBe('no-cache');
    expect(res.headers.get('expires')).toBe('0');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-disposition')).toBe('inline; filename="certificate-NG-MST020-001.pdf"');
  });

  it('denies lookup by internal student_id and returns generic non-reflective 404', async () => {
    const req = new NextRequest('http://localhost:3000/api/certificates/mst020-secret-student-id/pdf');
    const res = await getCertificatePdf(req, {
      params: Promise.resolve({ id: 'mst020-secret-student-id' }),
    });

    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Certificate not found');
    expect(JSON.stringify(data)).not.toContain('mst020-secret-student-id');
  });

  it('immediately returns 410 after revocation without caching or leaking revocation_reason', async () => {
    const firstReq = new NextRequest('http://localhost:3000/api/certificates/NG-MST020-001/pdf');
    const firstRes = await getCertificatePdf(firstReq, { params: Promise.resolve({ id: 'NG-MST020-001' }) });
    expect(firstRes.status).toBe(200);

    store.certificates[0] = {
      ...validCert,
      is_valid: false,
      status: 'Revoked',
      revoked_at: '2026-12-30T10:00:00.000Z',
      revocation_reason: 'INTERNAL-CONFIDENTIAL-FRAUD-NOTE',
    };

    const secondReq = new NextRequest('http://localhost:3000/api/certificates/NG-MST020-001/pdf');
    const secondRes = await getCertificatePdf(secondReq, { params: Promise.resolve({ id: 'NG-MST020-001' }) });
    expect(secondRes.status).toBe(410);
    expect(secondRes.headers.get('cache-control')).toContain('no-store');
    expect(secondRes.headers.get('x-content-type-options')).toBe('nosniff');

    const body = await secondRes.json();
    expect(body.success).toBe(false);
    expect(body.status).toBe('Revoked');
    expect(body.revocation_reason).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain('INTERNAL-CONFIDENTIAL-FRAUD-NOTE');
  });

  it('treats Revoked, Fraudulent, Suspended, revoked_at, and revocation_reason as invalidated', () => {
    expect(isCertificateInvalidated(validCert)).toBe(false);
    expect(isCertificateInvalidated({ ...validCert, is_valid: false })).toBe(true);
    expect(isCertificateInvalidated({ ...validCert, status: 'Revoked' })).toBe(true);
    expect(isCertificateInvalidated({ ...validCert, status: 'Fraudulent' })).toBe(true);
    expect(isCertificateInvalidated({ ...validCert, status: 'Suspended' })).toBe(true);
    expect(isCertificateInvalidated({ ...validCert, revoked_at: '2026-12-30T00:00:00Z' })).toBe(true);
    expect(isCertificateInvalidated({ ...validCert, revocation_reason: 'Admin note' })).toBe(true);
    expect(isCertificateInvalidated(null)).toBe(true);
  });

  it('rejects malformed lookup IDs with 400 and no-store headers', async () => {
    const malformed = ['   ', 'a'.repeat(129), '%E0%A4%A', 'NG-001/../etc', 'NG-001\r\nInject'];
    for (const id of malformed) {
      const req = new NextRequest('http://localhost:3000/api/certificates/test/pdf');
      const res = await getCertificatePdf(req, { params: Promise.resolve({ id }) });
      expect(res.status).toBe(400);
      expect(res.headers.get('cache-control')).toContain('no-store');
    }
  });

  it('returns attachment disposition with sanitized filename when download=true', async () => {
    store.certificates[0] = { ...validCert, certificate_id: 'NG-MST020"QUOTE 001' };
    const req = new NextRequest(
      `http://localhost:3000/api/certificates/${encodeURIComponent(store.certificates[0].certificate_id)}/pdf?download=true`
    );
    const res = await getCertificatePdf(req, {
      params: Promise.resolve({ id: store.certificates[0].certificate_id }),
    });
    expect(res.status).toBe(200);
    const cd = res.headers.get('content-disposition') || '';
    expect(cd).toBe('attachment; filename="certificate-NG-MST020-QUOTE-001.pdf"');
  });

  it('verify page handles Fraudulent status and hides internal revocation_reason', () => {
    const pageSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/certificate/verify/[id]/page.tsx'),
      'utf8'
    );
    expect(pageSrc).toContain("cert.status === 'Fraudulent'");
    expect(pageSrc).not.toContain('Reason: <strong className="text-white">{cert.revocation_reason}');
    expect(pageSrc).not.toContain('The certificate ID &quot;{id}&quot;');
  });

  it('migration drops broad anon enumeration and fail-closed rollback does not restore it', () => {
    const fwd = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/20261231003000_mst020_harden_certificates_rls.sql'),
      'utf8'
    );
    const rb = fs.readFileSync(
      path.join(process.cwd(), 'supabase/rollbacks/20261231003000_mst020_harden_certificates_rls_rollback.sql'),
      'utf8'
    );
    expect(fwd).toContain('DROP POLICY IF EXISTS "Anyone can verify valid certificates" ON public.certificates');
    expect(fwd).toContain('REVOKE ALL ON TABLE public.certificates FROM anon');
    expect(fwd).toContain('verify_public_certificate');
    expect(rb).toContain('DROP FUNCTION IF EXISTS public.verify_public_certificate(text)');
    expect(rb).not.toContain('CREATE POLICY "Anyone can verify valid certificates"');
    expect(rb).not.toContain('GRANT SELECT ON');
  });
});
