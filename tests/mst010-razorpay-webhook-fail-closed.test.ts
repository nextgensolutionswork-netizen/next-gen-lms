import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { POST as razorpayWebhookPOST } from '@/app/api/webhooks/razorpay/route';
import { verifyRazorpayWebhookSignature } from '@/lib/services/payment-gateway-service';

describe('MST-010 — Razorpay Webhook Fail-Closed Signature Verification', () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  const sampleBody = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_mst010_syn', amount: 10000 } } },
  });

  it('rejects unsigned requests with HTTP 401 even when live Razorpay is NOT configured', async () => {
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const req = new NextRequest('http://localhost:3000/api/webhooks/razorpay', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: sampleBody,
    });

    const res = await razorpayWebhookPOST(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error).toMatch(/Missing x-razorpay-signature/i);
  });

  it('rejects blank/whitespace signature header with HTTP 401', async () => {
    const req = new NextRequest('http://localhost:3000/api/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': '   ',
      },
      body: sampleBody,
    });
    const res = await razorpayWebhookPOST(req);
    expect(res.status).toBe(401);
  });

  it('fails closed in production when RAZORPAY_WEBHOOK_SECRET is missing (rejects even fallback-signed payload)', async () => {
    (process.env as any).NODE_ENV = 'production';
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const fallbackSig = crypto
      .createHmac('sha256', 'rzp_webhook_secret_2026')
      .update(sampleBody)
      .digest('hex');

    expect(verifyRazorpayWebhookSignature(sampleBody, fallbackSig)).toBe(false);

    const req = new NextRequest('http://localhost:3000/api/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': fallbackSig,
      },
      body: sampleBody,
    });
    const res = await razorpayWebhookPOST(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toMatch(/not configured/i);
  });

  it('fails closed when VERCEL_ENV=production and RAZORPAY_WEBHOOK_SECRET is missing', async () => {
    (process.env as any).NODE_ENV = 'development';
    process.env.VERCEL_ENV = 'production';
    delete process.env.RAZORPAY_WEBHOOK_SECRET;

    const fallbackSig = crypto
      .createHmac('sha256', 'rzp_webhook_secret_2026')
      .update(sampleBody)
      .digest('hex');

    expect(verifyRazorpayWebhookSignature(sampleBody, fallbackSig)).toBe(false);
  });

  it('rejects forged signature with HTTP 401 when production secret is configured', async () => {
    (process.env as any).NODE_ENV = 'production';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'synthetic_prod_webhook_secret_mst010';

    const forgedSig = crypto
      .createHmac('sha256', 'wrong_secret')
      .update(sampleBody)
      .digest('hex');

    const req = new NextRequest('http://localhost:3000/api/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': forgedSig,
      },
      body: sampleBody,
    });
    const res = await razorpayWebhookPOST(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toMatch(/Invalid webhook signature/i);
  });

  it('accepts legitimately signed webhook in production when RAZORPAY_WEBHOOK_SECRET is configured', async () => {
    (process.env as any).NODE_ENV = 'production';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'synthetic_prod_webhook_secret_mst010';

    const body = JSON.stringify({ event: 'payment.ignored_synthetic_mst010', payload: {} });
    const validSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(body)
      .digest('hex');

    const req = new NextRequest('http://localhost:3000/api/webhooks/razorpay', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': validSig,
      },
      body,
    });
    const res = await razorpayWebhookPOST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('ok');
  });
});
