import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import {
  getReminderSchedulerHistory,
  runScheduledOnboardingReminders,
} from '@/lib/services/onboarding-enterprise-service';
import type { UserProfile } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function isAuthorizedCronSecret(request: NextRequest): boolean {
  const configuredSecret = process.env.CRON_SECRET;
  if (!configuredSecret) return false;
  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  return Boolean(token && token === configuredSecret);
}

export async function GET(request: NextRequest) {
  const auth = await authenticateApiRequest(request, {
    allowedRoles: ['super_admin', 'admin'],
    requiredPermission: 'onboarding:read',
  });
  if (auth.errorResponse) return auth.errorResponse;

  return NextResponse.json({
    success: true,
    timezone: 'Asia/Kolkata',
    history: getReminderSchedulerHistory(),
  });
}

export async function POST(request: NextRequest) {
  try {
    let actor: UserProfile;
    if (isAuthorizedCronSecret(request)) {
      actor = {
        id: 'system-cron',
        email: 'cron@nextgenlms.in',
        full_name: 'Scheduled Reminder Worker',
        role: 'super_admin',
        tenant_id: 'default',
        is_active: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    } else {
      const auth = await authenticateApiRequest(request, {
        allowedRoles: ['super_admin', 'admin'],
        requiredPermission: 'onboarding:write',
      });
      if (auth.errorResponse) return auth.errorResponse;
      actor = auth.user;
    }

    const body = await request.json().catch(() => ({}));
    const dryRun = Boolean(body?.dryRun);
    const result = await runScheduledOnboardingReminders(actor, { dryRun });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error: any) {
    const msg = error?.message || 'Scheduled reminder run failed.';
    const status = msg.includes('already in progress') ? 409 : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
