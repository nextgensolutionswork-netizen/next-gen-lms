import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as getNotifications, POST as postNotifications } from '@/app/api/workflow/notifications/route';
import { store } from '@/lib/services/data-store';
import { generateAuthCookieSignatureSync, AUTH_COOKIE_NAME, AUTH_SIG_COOKIE_NAME } from '@/lib/security/auth-cookie';
import type { UserProfile } from '@/types';

function makeSignedRequest(url: string, method: 'GET' | 'POST', actor: UserProfile) {
  const req = new NextRequest(new URL(url, 'http://localhost:3000'), {
    method,
    headers: { host: 'localhost:3000' },
  });
  const payload = JSON.stringify({
    id: actor.id,
    email: actor.email,
    role: actor.role,
    tenant_id: actor.tenant_id || 'default',
    is_active: true,
    full_name: actor.full_name,
  });
  req.cookies.set(AUTH_COOKIE_NAME, encodeURIComponent(payload));
  req.cookies.set(AUTH_SIG_COOKIE_NAME, generateAuthCookieSignatureSync(encodeURIComponent(payload)));
  return req;
}

const USER_A: UserProfile = {
  id: 'usr-notif-a',
  email: 'a@inst.edu',
  full_name: 'User A',
  role: 'accountant',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const USER_B: UserProfile = {
  id: 'usr-notif-b',
  email: 'b@inst.edu',
  full_name: 'User B',
  role: 'counsellor',
  tenant_id: 'default',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('Notifications API Performance & Isolation', () => {
  beforeEach(() => {
    store.hydrateFromDisk();
    store.users = [USER_A, USER_B];
    store.notifications = [
      ...Array.from({ length: 35 }, (_, i) => ({
        id: `notif-a-${i}`,
        tenant_id: 'default',
        user_id: USER_A.id,
        title: `Payment Alert ${i}`,
        message: `Message ${i}`,
        category: 'payment' as const,
        type: 'info' as const,
        is_read: i >= 5,
        action_url: '/accounts/approvals',
        created_at: new Date(Date.UTC(2026, 11, 7, 10, i, 0)).toISOString(),
      })),
      {
        id: 'notif-b-0',
        tenant_id: 'default',
        user_id: USER_B.id,
        title: 'User B Private Alert',
        message: 'Should not leak to A',
        category: 'payment' as const,
        type: 'info' as const,
        is_read: false,
        action_url: '/accounts/approvals',
        created_at: '2026-12-07T12:00:00Z',
      },
    ];
  });

  it('paginates to latest 20 notifications, computes unreadCount, and enforces user isolation', async () => {
    const t0 = performance.now();
    const res = await getNotifications(
      makeSignedRequest('http://localhost:3000/api/workflow/notifications?limit=20&offset=0', 'GET', USER_A)
    );
    const elapsedMs = performance.now() - t0;

    expect(res.status).toBe(200);
    expect(elapsedMs).toBeLessThan(500);

    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.notifications).toHaveLength(20);
    expect(json.unreadCount).toBe(5);
    expect(json.totalCount).toBe(35);
    expect(json.hasMore).toBe(true);
    expect(json.notifications.every((n: any) => n.user_id === USER_A.id)).toBe(true);
    expect(json.notifications[0].id).toBe('notif-a-34');
  });

  it('marks only the logged-in user notifications as read on POST', async () => {
    const postRes = await postNotifications(
      makeSignedRequest('http://localhost:3000/api/workflow/notifications', 'POST', USER_A)
    );
    expect(postRes.status).toBe(200);
    const postJson = await postRes.json();
    expect(postJson.unreadCount).toBe(0);

    // User B's unread notification remains unread
    const bRes = await getNotifications(
      makeSignedRequest('http://localhost:3000/api/workflow/notifications?limit=20&offset=0', 'GET', USER_B)
    );
    const bJson = await bRes.json();
    expect(bJson.unreadCount).toBe(1);
    expect(bJson.notifications).toHaveLength(1);
  });

  it('decouples notifications API from paymentTransaction and optimizes header/sidebar', () => {
    const routeSrc = fs.readFileSync(
      path.join(process.cwd(), 'app/api/workflow/notifications/route.ts'),
      'utf8'
    );
    const bellSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/layout/notification-bell.tsx'),
      'utf8'
    );
    const headerSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/layout/header.tsx'),
      'utf8'
    );
    const sidebarSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/layout/sidebar.tsx'),
      'utf8'
    );

    expect(routeSrc).not.toContain('paymentTransaction');
    expect(bellSrc).toContain('/api/workflow/notifications?limit=20');
    expect(bellSrc).toContain('60000');
    expect(headerSrc).toContain('NotificationBell');
    expect(sidebarSrc).toContain('NotificationBell');
    expect(sidebarSrc).toContain('prefetch={false}');
  });
});
