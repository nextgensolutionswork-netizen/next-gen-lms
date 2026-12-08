import { NextRequest, NextResponse } from 'next/server';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { store } from '@/lib/services/data-store';
import { tenantId } from '@/lib/auth/tenant';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import type { NotificationItem } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOTIF_CACHE_TTL_MS = 15_000;
const userNotifCache = new Map<
  string,
  {
    notifications: NotificationItem[];
    unreadCount: number;
    totalCount: number;
    expiresAt: number;
  }
>();

function cacheKey(tenant: string, userId: string, limit: number, offset: number): string {
  return `${tenant}:${userId}:${limit}:${offset}`;
}

function invalidateUserNotifCache(tenant: string, userId: string): void {
  const prefix = `${tenant}:${userId}:`;
  for (const key of userNotifCache.keys()) {
    if (key.startsWith(prefix)) userNotifCache.delete(key);
  }
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    const actorTenant = tenantId(actor);
    const limit = Math.min(100, Math.max(1, Number(request.nextUrl.searchParams.get('limit')) || 20));
    const offset = Math.max(0, Number(request.nextUrl.searchParams.get('offset')) || 0);

    const key = cacheKey(actorTenant, actor.id, limit, offset);
    const cached = userNotifCache.get(key);
    if (cached && Date.now() < cached.expiresAt) {
      return NextResponse.json(
        {
          success: true,
          notifications: cached.notifications,
          unreadCount: cached.unreadCount,
          totalCount: cached.totalCount,
          hasMore: offset + cached.notifications.length < cached.totalCount,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    let notifications: NotificationItem[] = [];
    let unreadCount = 0;
    let totalCount = 0;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const rpcRes = await db.rpc('get_user_notifications', {
        p_tenant: actorTenant,
        p_user_id: actor.id,
        p_limit: limit,
        p_offset: offset,
      });

      if (!rpcRes.error && rpcRes.data) {
        const payload = rpcRes.data as {
          notifications?: NotificationItem[];
          unreadCount?: number;
          totalCount?: number;
        };
        notifications = Array.isArray(payload.notifications) ? payload.notifications : [];
        unreadCount = Number(payload.unreadCount || 0);
        totalCount = Number(payload.totalCount || notifications.length);
      } else {
        // Fallback when RPC is not yet deployed: query normalized notifications table directly without locking
        const { data, count, error } = await db
          .from('notifications')
          .select('id, tenant_id, user_id, title, message, category, type, is_read, action_url, created_at', {
            count: 'exact',
          })
          .eq('tenant_id', actorTenant)
          .eq('user_id', actor.id)
          .order('created_at', { ascending: false })
          .range(offset, offset + limit - 1);

        if (!error && Array.isArray(data)) {
          notifications = data as NotificationItem[];
          totalCount = count ?? notifications.length;
          unreadCount = notifications.filter((n) => !n.is_read).length;
        }
      }
    } else {
      const own = (store.notifications || [])
        .filter((n) => n.user_id === actor.id && tenantId(n) === actorTenant)
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      totalCount = own.length;
      unreadCount = own.filter((n) => !n.is_read).length;
      notifications = own.slice(offset, offset + limit);
    }

    if (userNotifCache.size > 500) userNotifCache.clear();
    userNotifCache.set(key, {
      notifications,
      unreadCount,
      totalCount,
      expiresAt: Date.now() + NOTIF_CACHE_TTL_MS,
    });

    return NextResponse.json(
      {
        success: true,
        notifications,
        unreadCount,
        totalCount,
        hasMore: offset + notifications.length < totalCount,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch {
    return NextResponse.json({ success: false, error: 'Valid session required.' }, { status: 401 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    const actorTenant = tenantId(actor);

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const rpcRes = await db.rpc('mark_user_notifications_read', {
        p_tenant: actorTenant,
        p_user_id: actor.id,
      });

      if (rpcRes.error) {
        await db
          .from('notifications')
          .update({ is_read: true })
          .eq('tenant_id', actorTenant)
          .eq('user_id', actor.id)
          .eq('is_read', false);
      }
    } else {
      for (const n of store.notifications || []) {
        if (n.user_id === actor.id && tenantId(n) === actorTenant) {
          n.is_read = true;
        }
      }
    }

    invalidateUserNotifCache(actorTenant, actor.id);

    return NextResponse.json(
      { success: true, unreadCount: 0 },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch {
    return NextResponse.json({ success: false, error: 'Valid session required.' }, { status: 401 });
  }
}
