import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomUUID } from 'crypto';
import { mkdir, readFile, writeFile } from 'fs/promises';
import path from 'path';
import os from 'os';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { tenantId } from '@/lib/auth/tenant';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { validateFile } from '@/lib/services/storage-service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const root = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
  ? path.join(os.tmpdir(), 'data', 'payment-proofs')
  : path.resolve(process.cwd(), 'data', 'payment-proofs');
const mime: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' };
function fail(error: unknown) {
  const message = error instanceof Error ? error.message : 'Payment proof operation failed.';
  return NextResponse.json({ success: false, error: message }, { status: message.startsWith('Unauthorized') ? 401 : /Forbidden/.test(message) ? 403 : 400 });
}
export async function POST(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['counsellor', 'counsellor_lead', 'onboarding_team', 'accountant', 'admin', 'super_admin'].includes(actor.role)) throw new Error('Forbidden: Payment staff access required.');
    const form = await request.formData();
    const file = form.get('file') as File | null;
    if (!file || typeof file.arrayBuffer !== 'function') throw new Error('Select a payment proof file.');
    const validation = validateFile({ name: file.name, size: file.size, type: file.type }, 'payment-proofs');
    if (!validation.valid) throw new Error(validation.error);
    const extension = file.name.split('.').pop()!.toLowerCase();
    const objectPath = `${hash(tenantId(actor))}/${hash(actor.id)}/${randomUUID()}.${extension}`;
    const buffer = Buffer.from(await file.arrayBuffer());
    if (isLiveSupabaseEnabled()) {
      const { error } = await createAdminClient().storage.from('payment-proofs').upload(objectPath, buffer, { contentType: mime[extension], upsert: false });
      if (error) throw new Error(error.message);
    } else {
      const target = path.join(root, objectPath);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, buffer, { flag: 'wx' });
    }
    return NextResponse.json({ success: true, bucket: 'payment-proofs', path: objectPath, url: `/api/fees/proof?path=${encodeURIComponent(objectPath)}` });
  } catch (error) { return fail(error); }
}
export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!['counsellor', 'counsellor_lead', 'onboarding_team', 'accountant', 'admin', 'super_admin'].includes(actor.role)) throw new Error('Forbidden: Payment staff access required.');
    const objectPath = request.nextUrl.searchParams.get('path') || '';
    if (!/^[a-f0-9]{64}\/[a-f0-9]{64}\/[a-f0-9-]{36}\.(png|jpe?g|webp|pdf)$/.test(objectPath)) throw new Error('Invalid payment proof path.');
    const [tenant, owner] = objectPath.split('/');
    if (tenant !== hash(tenantId(actor)) || ((actor.role === 'counsellor' || actor.role === 'onboarding_team') && owner !== hash(actor.id))) throw new Error('Forbidden: Payment proof belongs to another account.');
    if (isLiveSupabaseEnabled()) {
      const { data, error } = await createAdminClient().storage.from('payment-proofs').createSignedUrl(objectPath, 60);
      if (error || !data) throw new Error('Payment proof not found.');
      return NextResponse.redirect(data.signedUrl, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const bytes = await readFile(path.join(root, objectPath));
    return new NextResponse(bytes, { headers: { 'Content-Type': mime[objectPath.split('.').pop()!], 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) { return fail(error); }
}
