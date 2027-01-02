import { NextRequest, NextResponse } from 'next/server';
import { createLead } from '@/lib/services/crm-service';
import { store } from '@/lib/services/data-store';
import { recordAuditLog } from '@/lib/services/audit-service';
import { validatePhoneNumber } from '@/lib/utils/phone-validation';
import { isProductionEnvironment } from '@/lib/supabase/db';
import { tenantId } from '@/lib/auth/tenant';
import { UserProfile } from '@/types';
import crypto from 'crypto';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };
const FORBIDDEN_CREDENTIAL_QUERY_PARAMS = ['secret', 'token', 'api_key', 'apikey', 'key', 'auth'];
const VALID_TENANT_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;

/**
 * MST-024 (INT-002): Resolve the authoritative bound tenant for TeleCRM ingestion.
 * - Production-like environments require explicit valid TELECRM_TENANT_ID (fail closed 503).
 * - Non-production environments fall back to 'default' only when TELECRM_TENANT_ID is unset.
 */
function resolveBoundTelecrmTenant(): { ok: true; tenantId: string } | { ok: false; status: number; reason: string } {
  const configured = process.env.TELECRM_TENANT_ID?.trim();
  if (configured) {
    if (!VALID_TENANT_ID_RE.test(configured)) {
      return {
        ok: false,
        status: 503,
        reason: 'Server configuration error: TELECRM_TENANT_ID has an invalid format',
      };
    }
    return { ok: true, tenantId: configured };
  }
  if (isProductionEnvironment()) {
    return {
      ok: false,
      status: 503,
      reason: 'Server configuration error: TELECRM_TENANT_ID is not configured in this environment',
    };
  }
  return { ok: true, tenantId: 'default' };
}

function redactSensitiveText(value: unknown): string {
  const str = typeof value === 'string' ? value : String(value ?? '');
  return str
    .replace(/([?&](?:secret|token|api_key|apikey|key|auth)=)[^&\s]*/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)\S+/gi, '$1[REDACTED]');
}

function maskPhoneForLog(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length <= 4) return '[REDACTED]';
  return `***${digits.slice(-4)}`;
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Deterministic dedicated system identity for automated TeleCRM integration.
 * Prevents webhook requests from stealing or impersonating human administrator accounts.
 */
const TELECRM_SYSTEM_INTEGRATION_ACTOR: UserProfile = {
  id: '00000000-0000-4000-a000-000000000001',
  tenant_id: 'default',
  email: 'integration@telecrm.system.local',
  full_name: 'TeleCRM Integration Service',
  role: 'admin',
  is_active: true,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

/**
 * Validates TeleCRM webhook authorization using approved HTTP headers ONLY.
 * Supported headers:
 * - 'x-telecrm-secret'
 * - 'x-webhook-secret'
 * - 'Authorization: Bearer <secret>'
 *
 * MST-023 (INT-001): Query-string credentials (?secret=, ?token=, etc.) are
 * strictly prohibited and rejected so secrets cannot leak into access logs.
 */
function verifyTelecrmWebhookSecret(request: NextRequest): {
  isValid: boolean;
  status?: number;
  reason?: string;
  queryCredentialRejected?: boolean;
} {
  const lowerKeys = Array.from(request.nextUrl.searchParams.keys()).map((k) => k.toLowerCase());
  const forbiddenParam = FORBIDDEN_CREDENTIAL_QUERY_PARAMS.find((p) => lowerKeys.includes(p));
  if (forbiddenParam) {
    return {
      isValid: false,
      status: 400,
      queryCredentialRejected: true,
      reason: 'Webhook credentials must not be passed in URL query parameters. Use approved HTTP headers.',
    };
  }

  const configuredSecret =
    process.env.TELECRM_WEBHOOK_SECRET ||
    (!isProductionEnvironment() ? 'telecrm_webhook_dev_secret' : undefined);

  if (!configuredSecret) {
    return {
      isValid: false,
      status: 503,
      reason: 'Server configuration error: TELECRM_WEBHOOK_SECRET is not configured in this environment',
    };
  }

  const authHeader = request.headers.get('authorization');
  const bearerToken =
    authHeader && /^Bearer\s+/i.test(authHeader)
      ? authHeader.replace(/^Bearer\s+/i, '').trim()
      : null;

  const incomingSecret =
    request.headers.get('x-telecrm-secret') ||
    request.headers.get('x-webhook-secret') ||
    bearerToken;

  if (!incomingSecret) {
    return {
      isValid: false,
      status: 401,
      reason: 'Missing webhook authentication credentials. Provide x-telecrm-secret or Authorization header.',
    };
  }

  // Constant-time comparison to prevent timing attacks
  const bufA = Buffer.from(incomingSecret.trim());
  const bufB = Buffer.from(configuredSecret.trim());

  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return {
      isValid: false,
      status: 401,
      reason: 'Invalid webhook authentication secret',
    };
  }

  return { isValid: true };
}

/**
 * TeleCRM Webhook Ingestion Route
 * Handles authenticated automated lead ingestion, webhook retries, and duplicate prevention.
 */
export async function POST(request: NextRequest) {
  try {
    // 1. Mandatory Webhook Authentication & Authorization Check
    const authCheck = verifyTelecrmWebhookSecret(request);
    if (!authCheck.isValid) {
      await recordAuditLog({
        user_id: TELECRM_SYSTEM_INTEGRATION_ACTOR.id,
        user_name: 'Unauthenticated Webhook Caller',
        user_role: 'system' as any,
        action: 'SECURITY_ALERT',
        module: 'CRM',
        record_id: 'telecrm-webhook',
        new_value: {
          error: redactSensitiveText(authCheck.reason),
          query_credential_rejected: Boolean(authCheck.queryCredentialRejected),
          ip: request.headers.get('x-forwarded-for') || 'unknown',
          path: '/api/webhooks/telecrm',
        },
      });

      return NextResponse.json(
        { success: false, error: authCheck.reason || 'Unauthorized' },
        { status: authCheck.status || 401, headers: NO_STORE_HEADERS }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: 'Invalid JSON payload received from TeleCRM webhook' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // 2. MST-024 (INT-002): Bind integration identity to authoritative server-configured tenant
    const tenantCheck = resolveBoundTelecrmTenant();
    if (!tenantCheck.ok) {
      await recordAuditLog({
        user_id: TELECRM_SYSTEM_INTEGRATION_ACTOR.id,
        user_name: TELECRM_SYSTEM_INTEGRATION_ACTOR.full_name,
        user_role: 'system' as any,
        action: 'INTEGRATION_ERROR',
        module: 'CRM',
        record_id: 'telecrm-webhook',
        new_value: { error: redactSensitiveText(tenantCheck.reason) },
      });
      return NextResponse.json(
        { success: false, error: tenantCheck.reason },
        { status: tenantCheck.status, headers: NO_STORE_HEADERS }
      );
    }
    const boundTenant = tenantCheck.tenantId;

    // Extract lead fields supporting both nested and flat TeleCRM webhook schemas
    const rawLead = body.lead || body.data || body;

    // Reject client-supplied tenant mismatch (never allow cross-tenant injection via body or header)
    const claimedTenant =
      (typeof request.headers.get('x-tenant-id') === 'string' && request.headers.get('x-tenant-id')!.trim()) ||
      (typeof rawLead?.tenant_id === 'string' && rawLead.tenant_id.trim()) ||
      (typeof body.tenant_id === 'string' && body.tenant_id.trim()) ||
      null;
    if (claimedTenant && claimedTenant !== boundTenant) {
      await recordAuditLog({
        user_id: TELECRM_SYSTEM_INTEGRATION_ACTOR.id,
        user_name: TELECRM_SYSTEM_INTEGRATION_ACTOR.full_name,
        user_role: 'system' as any,
        action: 'SECURITY_ALERT',
        module: 'CRM',
        record_id: 'telecrm-webhook',
        new_value: {
          error: 'Tenant mismatch rejected for TeleCRM webhook',
          bound_tenant: boundTenant,
        },
      });
      return NextResponse.json(
        { success: false, error: 'Forbidden: Webhook payload tenant does not match bound integration tenant.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    const fullName = rawLead.full_name || rawLead.name || rawLead.lead_name || 'TeleCRM Prospect';
    const rawPhone = rawLead.phone || rawLead.mobile || rawLead.contact_number || rawLead.phone_number;
    const email = rawLead.email || undefined;
    const rawCountryCode = rawLead.country_code || '+91';
    const notes = rawLead.notes || rawLead.remarks || rawLead.message || '';
    const courseId = rawLead.interested_course_id || rawLead.course_id;
    const courseName = rawLead.interested_course_name || rawLead.course_name || rawLead.course;
    const externalLeadId = String(body.event_id || rawLead.external_lead_id || rawLead.lead_id || rawLead.id || '');
    const idempotencyKey = String(body.idempotency_key || request.headers.get('x-idempotency-key') || externalLeadId || '');

    if (!rawPhone || !String(rawPhone).trim()) {
      return NextResponse.json(
        { success: false, error: 'Mobile phone number is mandatory for TeleCRM lead ingestion' },
        { status: 400 }
      );
    }

    // Validate and normalize phone
    const phoneValidation = validatePhoneNumber(rawCountryCode, String(rawPhone).trim(), 'Mobile number', false);
    if (!phoneValidation.isValid) {
      await recordAuditLog({
        user_id: TELECRM_SYSTEM_INTEGRATION_ACTOR.id,
        user_name: TELECRM_SYSTEM_INTEGRATION_ACTOR.full_name,
        user_role: 'system' as any,
        action: 'INTEGRATION_ERROR',
        module: 'CRM',
        record_id: externalLeadId || 'telecrm-unknown',
        new_value: {
          error: redactSensitiveText(phoneValidation.error),
          phone_masked: maskPhoneForLog(rawPhone),
        },
      });
      return NextResponse.json(
        { success: false, error: phoneValidation.error || 'Invalid mobile phone number format' },
        { status: 422 }
      );
    }

    // Match course against Course Master strictly within bound tenant
    let matchedCourseId: string | undefined;
    const tenantCourses = (store.courses || []).filter(
      (c) => tenantId(c as { tenant_id?: string }) === boundTenant
    );
    if (courseId) {
      const byId = tenantCourses.find(
        (c) => c.id === courseId || c.course_code.toLowerCase() === String(courseId).toLowerCase()
      );
      if (byId) matchedCourseId = byId.id;
    }
    if (!matchedCourseId && courseName) {
      const q = String(courseName).trim().toLowerCase();
      const matched = tenantCourses.find(
        (c) =>
          c.course_name.toLowerCase() === q ||
          c.course_code.toLowerCase() === q ||
          c.course_name.toLowerCase().includes(q)
      );
      if (matched) matchedCourseId = matched.id;
    }

    // Assign to active counsellor or counsellor lead STRICTLY within bound tenant
    const activeCounsellors = (store.users || []).filter(
      (u) =>
        tenantId(u) === boundTenant &&
        (u.role === 'counsellor' || u.role === 'counsellor_lead') &&
        u.is_active !== false
    );
    const assignedCounsellor = rawLead.counsellor_id
      ? activeCounsellors.find((c) => c.id === rawLead.counsellor_id) || activeCounsellors[0]
      : activeCounsellors[0];

    // Dedicated system actor bound strictly to the resolved integration tenant
    const systemActor: UserProfile = {
      ...TELECRM_SYSTEM_INTEGRATION_ACTOR,
      tenant_id: boundTenant,
    };

    const leadData: any = {
      full_name: fullName,
      phone: phoneValidation.normalized || String(rawPhone).trim(),
      country_code: phoneValidation.dialCode || '+91',
      whatsapp_country_code: phoneValidation.dialCode || '+91',
      whatsapp_number: phoneValidation.normalized || String(rawPhone).trim(),
      email,
      interested_course_id: matchedCourseId,
      counsellor_id: assignedCounsellor?.id,
      notes: notes ? `[TeleCRM Ingestion] ${notes}` : '[TeleCRM Ingestion]',
      lead_source: 'Other',
      campaign: 'TeleCRM Integration',
      stage: 'New',
      tenant_id: boundTenant,
      external_lead_id: externalLeadId || undefined,
      idempotency_key: idempotencyKey || undefined,
      rejectOnDuplicate: false, // Idempotent deduplication preserves existing lead
    };

    const resultLead = await createLead(leadData, systemActor);
    const wasDuplicate = Boolean((resultLead as any).is_duplicate_prevented);

    return NextResponse.json({
      success: true,
      lead: resultLead,
      duplicate_prevented: wasDuplicate,
      message: wasDuplicate
        ? 'Duplicate lead detected: existing record preserved and inquiry notes appended'
        : 'Lead created successfully',
    });
  } catch (err: any) {
    const safeErr = redactSensitiveText(err?.message || 'TeleCRM webhook ingestion failed');
    console.error('[TeleCRM Webhook Error]', safeErr);
    await recordAuditLog({
      user_id: TELECRM_SYSTEM_INTEGRATION_ACTOR.id,
      user_name: TELECRM_SYSTEM_INTEGRATION_ACTOR.full_name,
      user_role: 'system' as any,
      action: 'INTEGRATION_ERROR',
      module: 'CRM',
      record_id: 'telecrm-webhook',
      new_value: { error: safeErr },
    });
    return NextResponse.json(
      { success: false, error: 'TeleCRM webhook ingestion failed' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    service: 'TeleCRM Webhook Ingestion API',
    duplicate_prevention: 'Active (Canonical phone & idempotency-key based)',
    authentication: 'Mandatory (Shared Secret / Bearer Token)',
  });
}
