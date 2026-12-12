import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST } from '@/app/api/crm/leads/route';

const mocks = vi.hoisted(() => ({ auth: vi.fn(), create: vi.fn(), list: vi.fn() }));
vi.mock('@/lib/auth/payment-session', () => ({ authenticatePaymentRequest: mocks.auth }));
vi.mock('@/lib/services/crm-service', () => ({ createLead: mocks.create, getLeads: mocks.list }));
beforeEach(() => { vi.resetAllMocks(); });
const request = (payload: Record<string, unknown> = { full_name: 'Test', experience: 'Fresher', counsellor_id: 'spoofed' }) =>
  new NextRequest('http://localhost/api/crm/leads', { method: 'POST', body: JSON.stringify(payload) });

it('rejects unauthenticated reads and writes before calling privileged services', async () => {
  mocks.auth.mockRejectedValue(new Error('Unauthorized: Signed session required.'));
  expect((await GET(new NextRequest('http://localhost/api/crm/leads'))).status).toBe(401);
  expect((await POST(request())).status).toBe(401);
  expect(mocks.list).not.toHaveBeenCalled(); expect(mocks.create).not.toHaveBeenCalled();
});
it.each([{ role: 'student', tenant_id: 'default' }, { role: 'admin', tenant_id: 'another-institute' }])('denies access outside the legacy CRM scope: %o', async (actor) => {
  mocks.auth.mockResolvedValue(actor);
  expect((await POST(request())).status).toBe(403);
  expect(mocks.create).not.toHaveBeenCalled();
});
it('rejects counsellor attempts to assign a lead to another salesperson (403)', async () => {
  mocks.auth.mockResolvedValue({ id: 'staff-1', role: 'counsellor', tenant_id: 'default', is_active: true });
  expect((await POST(request({ full_name: 'Test', experience: 'Fresher', counsellor_id: 'spoofed' }))).status).toBe(403);
  expect(mocks.create).not.toHaveBeenCalled();
});
it('binds a counsellor submission to the authenticated staff member when Assigned Sales is omitted or matches', async () => {
  mocks.auth.mockResolvedValue({ id: 'staff-1', role: 'counsellor', tenant_id: 'default', is_active: true });
  mocks.create.mockResolvedValue({ id: 'saved' });
  expect((await POST(request({ full_name: 'Test', experience: 'Fresher' }))).status).toBe(200);
  expect(mocks.create).toHaveBeenCalledWith({ full_name: 'Test', experience: 'Fresher', counsellor_id: 'staff-1' }, expect.objectContaining({ id: 'staff-1', is_active: true }));

  mocks.create.mockClear();
  expect((await POST(request({ full_name: 'Test', experience: 'Fresher', counsellor_id: 'staff-1' }))).status).toBe(200);
  expect(mocks.create).toHaveBeenCalledWith({ full_name: 'Test', experience: 'Fresher', counsellor_id: 'staff-1' }, expect.objectContaining({ id: 'staff-1', is_active: true }));
});
it('permits authorized admin to assign another counsellor when creating a lead', async () => {
  mocks.auth.mockResolvedValue({ id: 'admin-1', role: 'admin', tenant_id: 'default', is_active: true });
  mocks.create.mockResolvedValue({ id: 'saved-admin' });
  expect((await POST(request({ full_name: 'Test', experience: 'Fresher', counsellor_id: 'staff-2' }))).status).toBe(200);
  expect(mocks.create).toHaveBeenCalledWith({ full_name: 'Test', experience: 'Fresher', counsellor_id: 'staff-2' }, expect.objectContaining({ id: 'admin-1', role: 'admin' }));
});
