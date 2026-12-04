import { NextRequest, NextResponse } from 'next/server';
import { getCertificateByVerificationId } from '@/lib/services/certificate-service';
import { store } from '@/lib/services/data-store';
import { generateCertificatePdfBuffer } from '@/lib/services/pdf-service';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const rawId = decodeURIComponent(String((await params)?.id || '')).trim();
    if (!rawId) {
      return NextResponse.json(
        { success: false, error: 'Certificate ID or verification code is required' },
        { status: 400 }
      );
    }

    if (!isLiveSupabaseEnabled()) {
      store.hydrateFromDisk();
    }

    const cert =
      (await getCertificateByVerificationId(rawId)) ||
      (store.certificates || []).find((c) => c.student_id === rawId);

    if (!cert) {
      return NextResponse.json(
        {
          success: false,
          error: `Verified certificate '${rawId}' not found in institutional ledger`,
        },
        { status: 404 }
      );
    }

    // G18: Block download if certificate has been revoked, suspended, or flagged as fraudulent
    if (!cert.is_valid || cert.status === 'Revoked' || cert.status === 'Fraudulent' || cert.status === 'Suspended') {
      return NextResponse.json(
        {
          success: false,
          error: `Certificate '${cert.certificate_id}' has been ${cert.status || 'revoked'} and is invalid. Official PDF download is permanently disabled.`,
          revocation_reason: cert.revocation_reason,
          status: cert.status,
        },
        { status: 410 }
      );
    }

    const pdfBuffer = await generateCertificatePdfBuffer(cert);

    const { searchParams } = new URL(request.url);
    const isDownload = searchParams.get('download') === 'true';
    const dispositionType = isDownload ? 'attachment' : 'inline';
    const filename = `certificate-${cert.certificate_id}.pdf`;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${dispositionType}; filename="${filename}"`,
        'Content-Length': String(pdfBuffer.length),
        'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
      },
    });
  } catch (error: any) {
    console.error('Error generating certificate PDF:', error);
    return NextResponse.json(
      {
        success: false,
        error: error.message || 'Failed to generate certificate PDF',
      },
      { status: 500 }
    );
  }
}
