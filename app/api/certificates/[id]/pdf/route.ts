import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { generateCertificatePdfBuffer } from '@/lib/services/pdf-service';
import { isCertificateInvalidated } from '@/lib/services/certificate-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
  'X-Content-Type-Options': 'nosniff',
};

function normalizeLookupId(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const trimmed = decoded.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (/[\x00-\x1f\x7f/\\]/.test(trimmed)) return null;
  return trimmed;
}

function sanitizeFilename(value: string): string {
  const safe = value.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 100);
  return safe || 'certificate';
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    store.hydrateFromDisk();

    const lookupId = normalizeLookupId((await params)?.id);
    if (!lookupId) {
      return NextResponse.json(
        { success: false, error: 'Valid certificate ID or verification code is required' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const normalizedLower = lookupId.toLowerCase();
    // MST-020: Never match by internal student_id; only match certificate serial or ID
    const cert = store.certificates.find(
      (c) =>
        c.id === lookupId ||
        c.certificate_id.toLowerCase() === normalizedLower
    );

    if (!cert) {
      return NextResponse.json(
        {
          success: false,
          error: 'Certificate not found',
        },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    // MST-020 / G18: Block download if certificate is revoked, suspended, or fraudulent
    // Never expose internal revocation_reason on public unauthenticated lookup
    if (isCertificateInvalidated(cert)) {
      return NextResponse.json(
        {
          success: false,
          error: 'This certificate is no longer valid. Official PDF download is disabled.',
          status: cert.status || 'Revoked',
        },
        { status: 410, headers: NO_STORE_HEADERS }
      );
    }

    const pdfBuffer = await generateCertificatePdfBuffer(cert);

    const { searchParams } = new URL(request.url);
    const isDownload = searchParams.get('download') === 'true';
    const dispositionType = isDownload ? 'attachment' : 'inline';
    const filename = `certificate-${sanitizeFilename(cert.certificate_id)}.pdf`;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${dispositionType}; filename="${filename}"`,
        'Content-Length': String(pdfBuffer.length),
        ...NO_STORE_HEADERS,
      },
    });
  } catch (error: any) {
    console.error('Error generating certificate PDF:', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to generate certificate PDF',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
