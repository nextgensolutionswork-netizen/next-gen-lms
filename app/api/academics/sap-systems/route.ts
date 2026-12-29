import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { recordAuditLog } from '@/lib/services/audit-service';
import { store } from '@/lib/services/data-store';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled, isProductionEnvironment } from '@/lib/supabase/db';
import { tenantId } from '@/lib/auth/tenant';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { canActorAccessSapAllocation } from '@/lib/services/sap-entitlement-service';
import { detectSapModuleFromSystemName, inferSapServerType } from '@/lib/utils/sap-server-catalog';
import { SAP_SYSTEM_COLUMNS } from '@/lib/db/projections';
import type { SapServerAllocation, SapServerSystem, Student, UserProfile } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_VIEW_ROLES = ['super_admin', 'admin', 'trainer', 'support', 'onboarding_team', 'accountant', 'student'];
const ALLOWED_MANAGE_ROLES = ['super_admin', 'admin'];

const createSystemSchema = z.object({
  action: z.literal('create'),
  system_name: z.string().trim().min(2).max(120),
  server_type: z.enum(['SAP_ECC', 'SAP_S4HANA']).optional(),
  sap_module: z.enum(['FICO', 'MM', 'ABAP']).optional(),
  sid: z.string().trim().min(2).max(10),
  instance_number: z.string().trim().min(1).max(10),
  server_host: z.string().trim().min(2).max(200),
  sap_router: z.string().trim().max(200).optional(),
  default_client: z.string().trim().min(1).max(10).optional(),
  description: z.string().trim().max(500).optional(),
  status: z.enum(['Online', 'Maintenance', 'Offline']).optional(),
  is_active: z.boolean().optional(),
});

const updateSystemSchema = z.object({
  action: z.literal('update'),
  systemId: z.string().min(1),
  data: z.object({
    system_name: z.string().trim().min(2).max(120).optional(),
    server_type: z.enum(['SAP_ECC', 'SAP_S4HANA']).optional(),
    sap_module: z.enum(['FICO', 'MM', 'ABAP']).optional(),
    sid: z.string().trim().min(2).max(10).optional(),
    instance_number: z.string().trim().min(1).max(10).optional(),
    server_host: z.string().trim().min(2).max(200).optional(),
    sap_router: z.string().trim().max(200).optional(),
    default_client: z.string().trim().min(1).max(10).optional(),
    description: z.string().trim().max(500).optional(),
    status: z.enum(['Online', 'Maintenance', 'Offline']).optional(),
    is_active: z.boolean().optional(),
  }),
});

const toggleActiveSchema = z.object({
  action: z.literal('toggle_active'),
  systemId: z.string().min(1),
  is_active: z.boolean(),
});

const deleteSystemSchema = z.object({
  action: z.literal('delete'),
  systemId: z.string().min(1),
});

const postSchema = z.discriminatedUnion('action', [
  createSystemSchema,
  updateSystemSchema,
  toggleActiveSchema,
  deleteSystemSchema,
]);

function canActorAccessSystem(sys: SapServerSystem, actor: UserProfile): boolean {
  const sysTenant = (sys as any).tenant_id;
  if (sysTenant && sysTenant !== tenantId(actor)) return false;

  const sysInst = (sys as any).institute_id;
  if (sysInst && actor.role !== 'super_admin' && !actor.tenant_wide_access) {
    const allowed = Array.isArray(actor.allowed_institutes) ? actor.allowed_institutes : [];
    if (actor.institute_id !== sysInst && !allowed.includes(sysInst)) {
      return false;
    }
  }
  return true;
}

export async function GET(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!ALLOWED_VIEW_ROLES.includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: SAP server access requires authorized staff or student role.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    let systems: SapServerSystem[] = [];
    let visibleSystemIdsForStudent: Set<string> | null = null;

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const { data, error } = await db
        .from('sap_server_systems')
        .select(SAP_SYSTEM_COLUMNS)
        .order('created_at', { ascending: true });

      if (error) {
        return NextResponse.json(
          { success: false, error: `Failed to load authoritative SAP server systems: ${error.message}` },
          { status: 500, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      systems = (data || []) as SapServerSystem[];

      if (actor.role === 'student') {
        const [allocRes, stuRes] = await Promise.all([
          db.from('sap_server_allocations').select('id, system_id, student_id, tenant_id, institute_id'),
          db.from('students').select('id, user_id, email, tenant_id, institute_id'),
        ]);
        const studentsById = new Map(((stuRes.data || []) as Student[]).map((s) => [s.id, s]));
        visibleSystemIdsForStudent = new Set(
          ((allocRes.data || []) as SapServerAllocation[])
            .filter((alloc) => canActorAccessSapAllocation(actor, alloc, studentsById.get(alloc.student_id)))
            .map((alloc) => alloc.system_id)
        );
      }
    } else if (!isProductionEnvironment()) {
      systems = [...(store.sapSystems || [])];
      if (actor.role === 'student') {
        const studentsById = new Map((store.students || []).map((s) => [s.id, s]));
        visibleSystemIdsForStudent = new Set(
          (store.sapAllocations || [])
            .filter((alloc) => canActorAccessSapAllocation(actor, alloc, studentsById.get(alloc.student_id)))
            .map((alloc) => alloc.system_id)
        );
      }
    }

    const visible = systems
      .filter((sys) => {
        if (!canActorAccessSystem(sys, actor)) return false;
        if (visibleSystemIdsForStudent && !visibleSystemIdsForStudent.has(sys.id)) return false;
        return true;
      })
      .map((sys) => ({
        ...sys,
        server_type: inferSapServerType(sys),
        sap_module: sys.sap_module || detectSapModuleFromSystemName(sys.system_name),
        is_active: sys.is_active !== false,
      }));
    return NextResponse.json(
      { success: true, systems: visible },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unauthorized';
    const status = msg.startsWith('Unauthorized') ? 401 : 403;
    return NextResponse.json(
      { success: false, error: msg },
      { status, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!validateCsrfOrigin(request)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: CSRF origin validation failed.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const actor = await authenticatePaymentRequest(request);
    if (!ALLOWED_MANAGE_ROLES.includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only administrators can modify SAP server systems.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const raw = await request.json();
    const parsed = postSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Invalid SAP server request.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const db = isLiveSupabaseEnabled() ? createAdminClient() : null;

    if (parsed.data.action === 'create') {
      const detectedModule = parsed.data.sap_module || detectSapModuleFromSystemName(parsed.data.system_name);
      const newSystem: SapServerSystem = {
        id: `sap-sys-${Date.now().toString().slice(-4)}`,
        system_name: parsed.data.system_name,
        server_type: parsed.data.server_type,
        sap_module: detectedModule,
        sid: parsed.data.sid.toUpperCase(),
        instance_number: parsed.data.instance_number,
        server_host: parsed.data.server_host,
        sap_router: parsed.data.sap_router || undefined,
        default_client: parsed.data.default_client || (parsed.data.server_type === 'SAP_ECC' ? '100' : '800'),
        description: parsed.data.description || '',
        status: parsed.data.status || 'Online',
        is_active: parsed.data.is_active !== false,
      };

      if (db) {
        const { error } = await db.from('sap_server_systems').insert(newSystem);
        if (error) {
          return NextResponse.json(
            { success: false, error: `Failed to create SAP server system: ${error.message}` },
            { status: 500, headers: { 'Cache-Control': 'no-store' } }
          );
        }
      } else {
        store.sapSystems.push(newSystem);
        store.persist();
      }

      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name || 'Administrator',
        user_role: actor.role,
        tenant_id: tenantId(actor),
        action: 'SAP_SYSTEM_CREATED',
        module: 'ACADEMICS',
        record_id: newSystem.id,
        new_value: newSystem,
      });

      return NextResponse.json(
        { success: true, system: newSystem },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (parsed.data.action === 'update') {
      const { systemId, data } = parsed.data;
      const detectedModule =
        data.sap_module || (data.system_name ? detectSapModuleFromSystemName(data.system_name) : undefined);
      const updatePayload = {
        ...data,
        ...(detectedModule ? { sap_module: detectedModule } : {}),
        ...(data.sid ? { sid: data.sid.toUpperCase() } : {}),
      };

      if (db) {
        const { data: existing, error: fetchErr } = await db
          .from('sap_server_systems')
          .select(SAP_SYSTEM_COLUMNS)
          .eq('id', systemId)
          .maybeSingle();
        if (fetchErr || !existing) {
          return NextResponse.json(
            { success: false, error: 'SAP server system not found.' },
            { status: 404, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (!canActorAccessSystem(existing as SapServerSystem, actor)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: You do not have permission to update this SAP server system.' },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        const { data: updated, error } = await db
          .from('sap_server_systems')
          .update(updatePayload)
          .eq('id', systemId)
          .select(SAP_SYSTEM_COLUMNS)
          .maybeSingle();

        if (error) {
          return NextResponse.json(
            { success: false, error: `Failed to update SAP server system: ${error.message}` },
            { status: 500, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (!updated) {
          return NextResponse.json(
            { success: false, error: 'SAP server system not found.' },
            { status: 404, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        await recordAuditLog({
          user_id: actor.id,
          user_name: actor.full_name || 'Administrator',
          user_role: actor.role,
          tenant_id: tenantId(actor),
          action: 'SAP_SYSTEM_UPDATED',
          module: 'ACADEMICS',
          record_id: systemId,
          old_value: existing,
          new_value: updated,
        });

        return NextResponse.json(
          { success: true, system: updated },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const sys = store.sapSystems.find((s) => s.id === systemId);
      if (!sys) {
        return NextResponse.json({ success: false, error: 'SAP server system not found.' }, { status: 404 });
      }
      if (!canActorAccessSystem(sys, actor)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You do not have permission to update this SAP server system.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      const oldSnapshot = { ...sys };
      Object.assign(sys, updatePayload);
      store.persist();
      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name || 'Administrator',
        user_role: actor.role,
        tenant_id: tenantId(actor),
        action: 'SAP_SYSTEM_UPDATED',
        module: 'ACADEMICS',
        record_id: systemId,
        old_value: oldSnapshot,
        new_value: { ...sys },
      });
      return NextResponse.json({ success: true, system: sys }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (parsed.data.action === 'toggle_active') {
      const { systemId, is_active } = parsed.data;
      let activeDependencyCount = 0;

      if (db) {
        const { data: existing, error: fetchErr } = await db
          .from('sap_server_systems')
          .select(SAP_SYSTEM_COLUMNS)
          .eq('id', systemId)
          .maybeSingle();
        if (fetchErr || !existing) {
          return NextResponse.json(
            { success: false, error: 'SAP server system not found.' },
            { status: 404, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        if (!canActorAccessSystem(existing as SapServerSystem, actor)) {
          return NextResponse.json(
            { success: false, error: 'Forbidden: You do not have permission to modify this SAP server system.' },
            { status: 403, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        const { count } = await db
          .from('sap_server_allocations')
          .select('id', { count: 'exact', head: true })
          .eq('system_id', systemId)
          .in('status', ['Pending Allocation', 'Active', 'Active – Complimentary', 'Active – Paid']);
        activeDependencyCount = typeof count === 'number' ? count : 0;

        const { data: updated, error } = await db
          .from('sap_server_systems')
          .update({ is_active })
          .eq('id', systemId)
          .select(SAP_SYSTEM_COLUMNS)
          .maybeSingle();

        if (error || !updated) {
          return NextResponse.json(
            { success: false, error: `Failed to update SAP server activation status: ${error?.message || 'Not found'}` },
            { status: 500, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        await recordAuditLog({
          user_id: actor.id,
          user_name: actor.full_name || 'Administrator',
          user_role: actor.role,
          tenant_id: tenantId(actor),
          action: is_active ? 'SAP_SYSTEM_ACTIVATED' : 'SAP_SYSTEM_DEACTIVATED',
          module: 'ACADEMICS',
          record_id: systemId,
          old_value: { is_active: (existing as any).is_active !== false, status: (existing as any).status },
          new_value: { is_active, active_dependencies_preserved: activeDependencyCount },
        });

        return NextResponse.json(
          { success: true, system: updated, active_dependencies: activeDependencyCount },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const sys = store.sapSystems.find((s) => s.id === systemId);
      if (!sys) {
        return NextResponse.json({ success: false, error: 'SAP server system not found.' }, { status: 404 });
      }
      if (!canActorAccessSystem(sys, actor)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You do not have permission to modify this SAP server system.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      activeDependencyCount = (store.sapAllocations || []).filter(
        (a) =>
          a.system_id === systemId &&
          ['Pending Allocation', 'Active', 'Active – Complimentary', 'Active – Paid'].includes(a.status)
      ).length;
      const prevActive = sys.is_active !== false;
      sys.is_active = is_active;
      store.persist();

      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name || 'Administrator',
        user_role: actor.role,
        tenant_id: tenantId(actor),
        action: is_active ? 'SAP_SYSTEM_ACTIVATED' : 'SAP_SYSTEM_DEACTIVATED',
        module: 'ACADEMICS',
        record_id: systemId,
        old_value: { is_active: prevActive },
        new_value: { is_active, active_dependencies_preserved: activeDependencyCount },
      });

      return NextResponse.json(
        { success: true, system: sys, active_dependencies: activeDependencyCount },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // delete — exclusively restricted to Super Admin
    if (actor.role !== 'super_admin') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Super Admin can permanently delete SAP server systems.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const { systemId } = parsed.data;
    if (db) {
      const { data: existing, error: fetchErr } = await db
        .from('sap_server_systems')
        .select(SAP_SYSTEM_COLUMNS)
        .eq('id', systemId)
        .maybeSingle();
      if (fetchErr || !existing) {
        return NextResponse.json(
          { success: false, error: 'SAP server system not found.' },
          { status: 404, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      if (!canActorAccessSystem(existing as SapServerSystem, actor)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You do not have permission to delete this SAP server system.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const { data: linkedAllocs, error: checkErr } = await db
        .from('sap_server_allocations')
        .select('id')
        .eq('system_id', systemId)
        .limit(1);
      if (checkErr) {
        return NextResponse.json(
          { success: false, error: 'Failed to verify linked allocations before deletion.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      if (Array.isArray(linkedAllocs) && linkedAllocs.length > 0) {
        return NextResponse.json(
          {
            success: false,
            error: 'Cannot delete SAP Server System while pending, active, or historical allocations reference it.',
          },
          { status: 409, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      const { error: delErr } = await db.from('sap_server_systems').delete().eq('id', systemId);
      if (delErr) {
        return NextResponse.json(
          { success: false, error: `Failed to delete SAP server system: ${delErr.message}` },
          { status: 500, headers: { 'Cache-Control': 'no-store' } }
        );
      }
    } else {
      const sysIdx = store.sapSystems.findIndex((s) => s.id === systemId);
      if (sysIdx === -1) {
        return NextResponse.json({ success: false, error: 'SAP server system not found.' }, { status: 404 });
      }
      if (!canActorAccessSystem(store.sapSystems[sysIdx], actor)) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You do not have permission to delete this SAP server system.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      const hasLinked = (store.sapAllocations || []).some((a) => a.system_id === systemId);
      if (hasLinked) {
        return NextResponse.json(
          {
            success: false,
            error: 'Cannot delete SAP Server System while pending, active, or historical allocations reference it.',
          },
          { status: 409, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      store.sapSystems.splice(sysIdx, 1);
      store.persist();
    }

    await recordAuditLog({
      user_id: actor.id,
      user_name: actor.full_name || 'Administrator',
      user_role: actor.role,
      action: 'SAP_SYSTEM_DELETED',
      module: 'ACADEMICS',
      record_id: systemId,
    });

    return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Unauthorized';
    const status = msg.startsWith('Unauthorized') ? 401 : 403;
    return NextResponse.json(
      { success: false, error: msg },
      { status, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
