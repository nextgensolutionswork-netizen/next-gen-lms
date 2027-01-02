import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import { AuditLog } from '@/types';
import { getAuthenticatedUserFromRequest } from '@/lib/auth/server-session';
import { AUTH_COOKIE_NAME } from '@/lib/security/auth-cookie';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { validatePhoneNumber } from '@/lib/utils/phone-validation';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };

const BASE_SETTINGS_FIELDS = [
  'id',
  'institute_name',
  'institute_logo',
  'logo_url',
  'tagline',
  'institute_address',
  'address',
  'phone',
  'email',
  'website',
  'currency',
  'default_currency',
  'academic_year',
  'admission_prefix',
  'receipt_prefix',
  'invoice_prefix',
  'student_code_prefix',
  'invoice_terms',
  'authorized_signatory_name',
  'authorized_signatory_designation',
  'timezone',
  'date_format',
  'updated_at',
] as const;

const FINANCE_SETTINGS_FIELDS = [
  'gst_number',
  'tax_enabled',
  'tax_rate',
  'bank_name',
  'bank_account_name',
  'bank_account_no',
  'bank_account_number',
  'bank_ifsc',
  'bank_branch',
  'upi_id',
] as const;

const ADMIN_SETTINGS_FIELDS = [
  'maintenance_mode',
  'enable_notifications',
  'sms_alerts_enabled',
  'email_alerts_enabled',
  'enable_email_notifications',
  'enable_sms_notifications',
  'enable_whatsapp_notifications',
] as const;

const FINANCE_SETTINGS_ROLES = new Set(['super_admin', 'admin', 'accountant']);
const ADMIN_SETTINGS_ROLES = new Set(['super_admin', 'admin']);

/**
 * MST-032 (CFG-001, CFG-002): Scope settings responses by authenticated role
 * and always exclude authorized_bank_accounts (served via /api/settings/bank-accounts).
 */
function sanitizeSettingsForRole(settings: Record<string, any>, role: string): Record<string, any> {
  const result: Record<string, any> = {};
  for (const key of BASE_SETTINGS_FIELDS) {
    if (key in settings) {
      result[key] = settings[key];
    }
  }
  if (FINANCE_SETTINGS_ROLES.has(role)) {
    for (const key of FINANCE_SETTINGS_FIELDS) {
      if (key in settings) {
        result[key] = settings[key];
      }
    }
  }
  if (ADMIN_SETTINGS_ROLES.has(role)) {
    for (const key of ADMIN_SETTINGS_FIELDS) {
      if (key in settings) {
        result[key] = settings[key];
      }
    }
  }
  return result;
}

export async function GET(req: NextRequest) {
  const authUser = await getAuthenticatedUserFromRequest(req);
  if (!authUser) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: Authentication is required to view settings.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }
  store.hydrateFromDisk();
  return NextResponse.json(
    {
      success: true,
      settings: sanitizeSettingsForRole(store.settings as Record<string, any>, authUser.role),
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(req: NextRequest) {
  try {
    // 1. RBAC Enforcement: Authenticate caller using cryptographic session verification
    const authUser = await getAuthenticatedUserFromRequest(req);
    if (!authUser) {
      return NextResponse.json(
        {
          success: false,
          error: 'Unauthorized: Administrative authentication session is required to modify system settings.',
        },
        { status: 401 }
      );
    }

    if (!['super_admin', 'admin'].includes(authUser.role)) {
      return NextResponse.json(
        {
          success: false,
          error: 'Forbidden: Administrative role (super_admin or admin) is required to modify system settings.',
        },
        { status: 403 }
      );
    }

    const effectiveRole = authUser.role;
    const effectiveUserId = authUser.id;
    const effectiveUserName = authUser.full_name;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, error: 'Invalid settings payload' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Explicit field whitelist - never allow arbitrary JSON keys injection
    const allowedFields = [
      'institute_name',
      'institute_logo',
      'logo_url',
      'tagline',
      'institute_address',
      'address',
      'phone',
      'email',
      'website',
      'gst_number',
      'tax_enabled',
      'tax_rate',
      'currency',
      'default_currency',
      'bank_name',
      'bank_account_name',
      'bank_account_no',
      'bank_account_number',
      'bank_ifsc',
      'bank_branch',
      'upi_id',
      'academic_year',
      'maintenance_mode',
      'admission_prefix',
      'receipt_prefix',
      'invoice_prefix',
      'student_code_prefix',
      'invoice_terms',
      'authorized_signatory_name',
      'authorized_signatory_designation',
      'timezone',
      'date_format',
      'enable_notifications',
      'sms_alerts_enabled',
      'email_alerts_enabled',
    ];

    const safeUpdates: Record<string, any> = {};
    for (const key of allowedFields) {
      if (key in body) {
        safeUpdates[key] = body[key];
      }
    }

    if (safeUpdates.phone && typeof safeUpdates.phone === 'string' && safeUpdates.phone.trim()) {
      const pCheck = validatePhoneNumber('IN', safeUpdates.phone, 'Official Phone', true);
      if (!pCheck.isValid) {
        return NextResponse.json({ success: false, error: pCheck.error || 'Invalid official phone number' }, { status: 400 });
      }
      safeUpdates.phone = pCheck.normalized || safeUpdates.phone;
    }

    const previousSettings = { ...store.settings };
    const bankAccountNo =
      safeUpdates.bank_account_no ||
      safeUpdates.bank_account_number ||
      store.settings.bank_account_no ||
      store.settings.bank_account_number ||
      '';

    const nextSettings = {
      ...store.settings,
      ...safeUpdates,
      bank_account_no: bankAccountNo,
      bank_account_number: bankAccountNo,
      updated_at: new Date().toISOString(),
    };

    // If live Supabase is enabled, persist authoritatively using server-side admin client
    // (caller is already authenticated and authorized as active super_admin/admin above).
    // Only send columns that exist on public.system_settings.
    if (isLiveSupabaseEnabled()) {
      try {
        const db = createAdminClient();
        const SYSTEM_SETTINGS_UUID = '11111111-1111-1111-1111-111111111111';
        const targetId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nextSettings.id || '')
          ? nextSettings.id
          : SYSTEM_SETTINGS_UUID;

        const { error: dbError } = await db.from('system_settings').upsert({
          id: targetId,
          institute_name: nextSettings.institute_name,
          tagline: nextSettings.tagline || '',
          address: nextSettings.address,
          phone: nextSettings.phone,
          email: nextSettings.email,
          gst_number: nextSettings.gst_number || '',
          default_currency: nextSettings.default_currency || 'INR',
          academic_year: nextSettings.academic_year || '2026-2027',
          receipt_prefix: nextSettings.receipt_prefix || 'REC',
          invoice_prefix: nextSettings.invoice_prefix || 'INV',
          timezone: nextSettings.timezone || 'Asia/Kolkata',
          enable_email_notifications: nextSettings.enable_email_notifications ?? true,
          enable_sms_notifications: nextSettings.enable_sms_notifications ?? false,
          updated_at: nextSettings.updated_at,
        });
        if (dbError) {
          console.warn('[Settings API] Supabase system_settings upsert error:', dbError.message);
          return NextResponse.json(
            { success: false, error: 'Failed to persist system settings.' },
            { status: 500, headers: NO_STORE_HEADERS }
          );
        }
      } catch (dbErr: any) {
        console.warn('[Settings API] Supabase system_settings upsert exception:', dbErr?.message);
        return NextResponse.json(
          { success: false, error: 'Failed to persist system settings.' },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }
    }

    store.settings = nextSettings;

    // Record audit log using authoritative authenticated actor only.
    const auditEntry: AuditLog = {
      id: `aud-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      user_id: effectiveUserId,
      user_name: effectiveUserName || 'Administrator',
      user_role: effectiveRole,
      action: 'SETTINGS_UPDATED',
      module: 'SETTINGS',
      record_id: store.settings.id || 'sys-01',
      old_value: previousSettings,
      new_value: store.settings,
      created_at: new Date().toISOString(),
    };

    if (!store.auditLogs) store.auditLogs = [];
    store.auditLogs.unshift(auditEntry);

    // Persist to server disk snapshot synchronously
    store.persistSync();
    store.persist();

    return NextResponse.json(
      {
        success: true,
        message: 'System settings successfully updated and persisted to disk',
        settings: sanitizeSettingsForRole(store.settings as Record<string, any>, authUser.role),
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to update settings' },
      { status: 500 }
    );
  }
}
