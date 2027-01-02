import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as streamGet } from '@/app/api/realtime/stream/route';
import { POST as broadcastPost } from '@/app/api/realtime/broadcast/route';
import { canDeliverRealtimeEvent, realtimeHub } from '@/lib/services/realtime-service';
import { generateAuthCookieSignatureSync } from '@/lib/security/auth-cookie';
import { store } from '@/lib/services/data-store';
import type { RealtimeMessageEvent, UserProfile } from '@/types';

function makeCookie(user: UserProfile) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = encodeURIComponent(
    JSON.stringify({
      id: user.id,
      email: user.email,
      role: user.role,
      tenant_id: user.tenant_id,
      is_active: user.is_active,
      iat: nowSec,
      exp: nowSec + 3600,
      jti: `mst021-${user.id}-${Math.random().toString(36).slice(2, 8)}`,
    })
  );
  return `next_gen_auth_user=${payload}; next_gen_auth_user_sig=${generateAuthCookieSignatureSync(payload)}`;
}

describe('MST-021 — Realtime Topic & Event Authorization', () => {
  const now = new Date().toISOString();
  let savedUsers: UserProfile[];

  const superAdmin: UserProfile = {
    id: 'mst021-super',
    email: 'super@mst021.local',
    full_name: 'Super Admin',
    role: 'super_admin',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const adminA: UserProfile = {
    id: 'mst021-admin-a',
    email: 'admin-a@mst021.local',
    full_name: 'Admin Alpha',
    role: 'admin',
    tenant_id: 'tenant-alpha',
    institute_id: 'inst-a',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const accountantA: UserProfile = {
    id: 'mst021-acc-a',
    email: 'acc-a@mst021.local',
    full_name: 'Accountant Alpha',
    role: 'accountant',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const trainerA: UserProfile = {
    id: 'mst021-trainer-a',
    email: 'trainer-a@mst021.local',
    full_name: 'Trainer Alpha',
    role: 'trainer',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  const studentA: UserProfile = {
    id: 'mst021-stu-a',
    email: 'stu-a@mst021.local',
    full_name: 'Student Alpha',
    role: 'student',
    tenant_id: 'tenant-alpha',
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    realtimeHub.reset();
    savedUsers = [...store.users];
    store.users = [superAdmin, adminA, accountantA, trainerA, studentA];
  });

  afterEach(() => {
    realtimeHub.reset();
    store.users = savedUsers;
  });

  describe('GET /api/realtime/stream authorization', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const req = new NextRequest('http://localhost:3000/api/realtime/stream?topics=academics');
      const res = await streamGet(req);
      expect(res.status).toBe(401);
    });

    it('blocks case-variation sensitive topic bypasses for trainer and student', async () => {
      for (const topic of ['FINANCE:payments', 'Audit:logs', 'System:alerts', 'Expenses:all', 'BULK_IMPORT']) {
        const res = await streamGet(
          new NextRequest(`http://localhost:3000/api/realtime/stream?topics=${encodeURIComponent(topic)}`, {
            headers: { cookie: makeCookie(trainerA) },
          })
        );
        expect(res.status, `trainer should be denied ${topic}`).toBe(403);
      }

      for (const topic of ['USER:other', 'NOTIFICATIONS:other', 'STUDENT:other', 'Doubt:1', 'Ticket:1']) {
        const res = await streamGet(
          new NextRequest(`http://localhost:3000/api/realtime/stream?topics=${encodeURIComponent(topic)}`, {
            headers: { cookie: makeCookie(studentA) },
          })
        );
        expect(res.status, `student should be denied ${topic}`).toBe(403);
      }
    });

    it('blocks cross-tenant topic subscription for non-super_admin and allows super_admin', async () => {
      const denied = await streamGet(
        new NextRequest('http://localhost:3000/api/realtime/stream?topics=tenant:tenant-beta', {
          headers: { cookie: makeCookie(adminA) },
        })
      );
      expect(denied.status).toBe(403);

      const allowed = await streamGet(
        new NextRequest('http://localhost:3000/api/realtime/stream?topics=tenant:tenant-beta', {
          headers: { cookie: makeCookie(superAdmin) },
        })
      );
      expect(allowed.status).toBe(200);
      await allowed.body?.cancel();
    });

    it('rejects invalid topic identifiers and >32 topics with 400', async () => {
      const badTopic = await streamGet(
        new NextRequest('http://localhost:3000/api/realtime/stream?topics=bad%20topic!$', {
          headers: { cookie: makeCookie(adminA) },
        })
      );
      expect(badTopic.status).toBe(400);

      const tooMany = Array.from({ length: 33 }, (_, i) => `t${i}`).join(',');
      const manyRes = await streamGet(
        new NextRequest(`http://localhost:3000/api/realtime/stream?topics=${tooMany}`, {
          headers: { cookie: makeCookie(adminA) },
        })
      );
      expect(manyRes.status).toBe(400);
    });
  });

  describe('POST /api/realtime/broadcast authorization', () => {
    const post = (body: unknown, user?: UserProfile) =>
      broadcastPost(
        new NextRequest('http://localhost:3000/api/realtime/broadcast', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(user ? { cookie: makeCookie(user) } : {}),
          },
          body: JSON.stringify(body),
        })
      );

    it('blocks trainer from broadcasting to SYSTEM, AUDIT, FINANCE, expenses, bulk_import, wildcard, or foreign tenant', async () => {
      for (const topic of ['SYSTEM:alert', 'AUDIT:log', 'FINANCE:payments', 'expenses:new', 'bulk_import', '*', 'tenant:tenant-beta']) {
        const res = await post({ topic, event: 'spoof', payload: {} }, trainerA);
        expect(res.status, `trainer broadcast to ${topic}`).toBe(403);
      }
    });

    it('blocks cross-tenant payload tenant_id spoofing and stamps authoritative tenant_id + published_by', async () => {
      const spoofRes = await post(
        { topic: 'academics', event: 'updated', payload: { tenant_id: 'tenant-beta' } },
        adminA
      );
      expect(spoofRes.status).toBe(403);

      const validRes = await post(
        { topic: 'academics', event: 'updated', payload: { message: 'ok' } },
        adminA
      );
      expect(validRes.status).toBe(200);
      const data = await validRes.json();
      expect(data.event.payload.tenant_id).toBe('tenant-alpha');
      expect(data.event.payload.institute_id).toBe('inst-a');
      expect(data.event.payload.published_by).toBe(adminA.id);
    });

    it('allows accountant to broadcast to finance:* within own tenant and rejects malformed payloads', async () => {
      const okRes = await post({ topic: 'finance:payments', event: 'updated', payload: {} }, accountantA);
      expect(okRes.status).toBe(200);

      expect((await post({ topic: 123, event: 'x' }, adminA)).status).toBe(400);
      expect((await post({ topic: 'academics', event: 'x', payload: ['bad'] }, adminA)).status).toBe(400);
    });
  });

  describe('canDeliverRealtimeEvent() fail-closed delivery filter', () => {
    const evt = (topic: string, payload: Record<string, unknown>): RealtimeMessageEvent => ({
      id: 'evt-1',
      topic,
      event: 'msg',
      payload,
      timestamp: now,
    });

    it('enforces case-insensitive tenant, institute, and sensitive-topic isolation', () => {
      expect(canDeliverRealtimeEvent(adminA, 'FINANCE:payments', evt('FINANCE:payments', {}))).toBe(false);
      expect(canDeliverRealtimeEvent(adminA, 'tenant:tenant-beta', evt('tenant:tenant-beta', { tenant_id: 'tenant-beta' }))).toBe(false);
      expect(canDeliverRealtimeEvent(adminA, 'academics', evt('academics', { tenant_id: 'tenant-beta' }))).toBe(false);
      expect(canDeliverRealtimeEvent(adminA, 'academics', evt('academics', { tenant_id: 'tenant-alpha', institute_id: 'inst-b' }))).toBe(false);
      expect(canDeliverRealtimeEvent(adminA, 'academics', evt('academics', { tenant_id: 'tenant-alpha', institute_id: 'inst-a' }))).toBe(true);
      expect(canDeliverRealtimeEvent(trainerA, 'USER:mst021-trainer-a', evt('USER:mst021-trainer-a', { tenant_id: 'tenant-alpha', user_id: 'other' }))).toBe(false);
      expect(canDeliverRealtimeEvent(trainerA, 'USER:mst021-trainer-a', evt('USER:mst021-trainer-a', { tenant_id: 'tenant-alpha', user_id: trainerA.id }))).toBe(true);
      expect(canDeliverRealtimeEvent(superAdmin, 'tenant:tenant-beta', evt('tenant:tenant-beta', { tenant_id: 'tenant-beta' }))).toBe(true);
    });
  });
});
