import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as telecrmPost } from '@/app/api/webhooks/telecrm/route';
import * as auditService from '@/lib/services/audit-service';
import * as crmService from '@/lib/services/crm-service';
import * as dbModule from '@/lib/supabase/db';

describe('MST-023 — TeleCRM Webhook Header-Only Auth & Log Redaction', () => {
  const SYNTHETIC_SECRET = 'mst023-synthetic-webhook-secret-value';
  const origSecret = process.env.TELECRM_WEBHOOK_SECRET;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.TELECRM_WEBHOOK_SECRET = SYNTHETIC_SECRET;
  });

  afterEach(() => {
    if (origSecret === undefined) {
      delete process.env.TELECRM_WEBHOOK_SECRET;
    } else {
      process.env.TELECRM_WEBHOOK_SECRET = origSecret;
    }
  });

  it('rejects credentials passed via URL query params (?secret=, ?token=, ?api_key=, ?auth=) and redacts audit logs', async () => {
    const auditSpy = vi.spyOn(auditService, 'recordAuditLog').mockResolvedValue(undefined as never);
    const leadSpy = vi.spyOn(crmService, 'createLead');

    for (const param of ['secret', 'token', 'api_key', 'apikey', 'key', 'auth']) {
      const req = new NextRequest(
        `http://localhost:3000/api/webhooks/telecrm?${param}=${SYNTHETIC_SECRET}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: '+919876543210', full_name: 'Test Lead' }),
        }
      );
      const res = await telecrmPost(req);
      expect(res.status, `query param ${param}`).toBe(400);
      expect(res.headers.get('cache-control')).toContain('no-store');
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(JSON.stringify(body)).not.toContain(SYNTHETIC_SECRET);
    }

    expect(leadSpy).not.toHaveBeenCalled();
    for (const call of auditSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain(SYNTHETIC_SECRET);
    }
  });

  it('rejects query param credentials even when a valid header is also provided', async () => {
    vi.spyOn(auditService, 'recordAuditLog').mockResolvedValue(undefined as never);
    const req = new NextRequest(
      `http://localhost:3000/api/webhooks/telecrm?secret=${SYNTHETIC_SECRET}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-telecrm-secret': SYNTHETIC_SECRET,
        },
        body: JSON.stringify({ phone: '+919876543210', full_name: 'Test Lead' }),
      }
    );
    const res = await telecrmPost(req);
    expect(res.status).toBe(400);
  });

  it('accepts valid secret via x-telecrm-secret, x-webhook-secret, and Authorization: Bearer headers', async () => {
    vi.spyOn(auditService, 'recordAuditLog').mockResolvedValue(undefined as never);
    vi.spyOn(crmService, 'createLead').mockResolvedValue({ id: 'lead-1', is_duplicate_prevented: false } as any);

    const headerVariants: Array<Record<string, string>> = [
      { 'x-telecrm-secret': SYNTHETIC_SECRET },
      { 'x-webhook-secret': SYNTHETIC_SECRET },
      { authorization: `Bearer ${SYNTHETIC_SECRET}` },
    ];

    for (const authHeader of headerVariants) {
      const req = new NextRequest('http://localhost:3000/api/webhooks/telecrm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader },
        body: JSON.stringify({ phone: '9876543210', full_name: 'Synthetic Prospect' }),
      });
      const res = await telecrmPost(req);
      expect(res.status).toBe(200);
    }
  });

  it('fails closed with 503 in production-like environment when TELECRM_WEBHOOK_SECRET is unset', async () => {
    vi.spyOn(auditService, 'recordAuditLog').mockResolvedValue(undefined as never);
    vi.spyOn(dbModule, 'isProductionEnvironment').mockReturnValue(true);
    delete process.env.TELECRM_WEBHOOK_SECRET;

    const req = new NextRequest('http://localhost:3000/api/webhooks/telecrm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-telecrm-secret': 'telecrm_webhook_dev_secret',
      },
      body: JSON.stringify({ phone: '9876543210', full_name: 'Synthetic Prospect' }),
    });
    const res = await telecrmPost(req);
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  it('masks raw phone numbers in INTEGRATION_ERROR audit logs on invalid phone', async () => {
    const auditSpy = vi.spyOn(auditService, 'recordAuditLog').mockResolvedValue(undefined as never);
    const req = new NextRequest('http://localhost:3000/api/webhooks/telecrm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-telecrm-secret': SYNTHETIC_SECRET },
      body: JSON.stringify({ phone: '123456', full_name: 'Bad Phone' }),
    });
    const res = await telecrmPost(req);
    expect(res.status).toBe(422);
    expect(auditSpy).toHaveBeenCalled();
    const serialized = JSON.stringify(auditSpy.mock.calls[0]);
    expect(serialized).not.toContain('123456');
    expect(serialized).toContain('***3456');
  });

  it('rejects missing or invalid header credentials with 401 and no-store', async () => {
    vi.spyOn(auditService, 'recordAuditLog').mockResolvedValue(undefined as never);

    const missing = await telecrmPost(
      new NextRequest('http://localhost:3000/api/webhooks/telecrm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '9876543210' }),
      })
    );
    expect(missing.status).toBe(401);
    expect(missing.headers.get('cache-control')).toContain('no-store');

    const wrong = await telecrmPost(
      new NextRequest('http://localhost:3000/api/webhooks/telecrm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-telecrm-secret': 'wrong-secret' },
        body: JSON.stringify({ phone: '9876543210' }),
      })
    );
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('cache-control')).toContain('no-store');
  });
});
