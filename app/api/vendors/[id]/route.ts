import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { validateCsrfOrigin } from '@/lib/security/rate-limiter';
import { canAccessInstituteRecord, tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { updateVendor, archiveVendor, deleteVendor } from '@/lib/services/finance-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const PatchVendorSchema = z.object({
  vendor_name: z.string().trim().min(1).max(200).optional(),
  contact_person: z.string().trim().min(1).max(200).optional(),
  phone: z.string().trim().max(50).optional(),
  email: z.string().trim().email().max(200).or(z.literal('')).optional(),
  category: z.enum(['Hardware / Server', 'Marketing', 'Facility', 'Software / Cloud', 'Honorarium', 'Other']).optional(),
  gst_number: z.string().trim().max(50).nullable().optional(),
  pan_number: z.string().trim().max(20).nullable().optional(),
  tds_section: z.string().trim().max(20).nullable().optional(),
  tds_rate: z.number().nonnegative().max(100).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  bank_name: z.string().trim().max(100).nullable().optional(),
  bank_account: z.string().trim().max(50).nullable().optional(),
  bank_account_number: z.string().trim().max(50).nullable().optional(),
  ifsc_code: z.string().trim().max(20).nullable().optional(),
  bank_ifsc: z.string().trim().max(20).nullable().optional(),
  status: z.enum(['Active', 'Archived']).optional(),
  is_active: z.boolean().optional(),
  archive: z.boolean().optional(),
});

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!validateCsrfOrigin(req)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }

    store.hydrateFromDisk();
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin', 'accountant'],
      requiredPermission: 'vendors:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const { id } = await context.params;
    const existing = store.vendors.find((v) => v.id === id);
    if (existing) {
      if (actor.role !== 'super_admin' && (existing as any).tenant_id && tenantId(existing) !== tenantId(actor)) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant vendor access denied.' }, { status: 403 });
      }
      if ((existing as any).institute_id && !canAccessInstituteRecord(actor, { tenant_id: tenantId(existing), institute_id: (existing as any).institute_id })) {
        return NextResponse.json({ success: false, error: 'Forbidden: Institute scope mismatch.' }, { status: 403 });
      }
    }

    const body = PatchVendorSchema.parse(await req.json());
    if (typeof body.archive === 'boolean') {
      const vendor = await archiveVendor(id, body.archive, actor.id);
      return NextResponse.json({ success: true, vendor });
    }

    const { archive: _ignore, ...rest } = body;
    const vendor = await updateVendor(
      id,
      {
        ...rest,
        email: rest.email ?? undefined,
        gst_number: rest.gst_number ?? undefined,
        pan_number: rest.pan_number ?? undefined,
        tds_section: rest.tds_section ?? undefined,
        tds_rate: rest.tds_rate ?? undefined,
        address: rest.address ?? undefined,
        notes: rest.notes ?? undefined,
        bank_name: rest.bank_name ?? undefined,
        bank_account_number: (rest.bank_account_number ?? rest.bank_account) ?? undefined,
        bank_ifsc: (rest.bank_ifsc ?? rest.ifsc_code) ?? undefined,
      },
      actor.id
    );
    return NextResponse.json({ success: true, vendor });
  } catch (err: any) {
    const msg = err?.message || 'Failed to update vendor record';
    const status = /not found/i.test(msg) ? 404 : /Forbidden/i.test(msg) ? 403 : 400;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    if (!validateCsrfOrigin(req)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Invalid request origin.' }, { status: 403 });
    }

    store.hydrateFromDisk();
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin', 'accountant'],
      requiredPermission: 'vendors:write',
    });
    if (auth.errorResponse) return auth.errorResponse;

    const actor = auth.user;
    const { id } = await context.params;
    const existing = store.vendors.find((v) => v.id === id);
    if (existing && actor.role !== 'super_admin' && (existing as any).tenant_id && tenantId(existing) !== tenantId(actor)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Cross-tenant vendor delete denied.' }, { status: 403 });
    }

    const deleted = await deleteVendor(id, actor.id);
    if (!deleted) {
      return NextResponse.json({ success: false, error: 'Vendor not found.' }, { status: 404 });
    }
    return NextResponse.json({ success: true, deleted: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to delete vendor' }, { status: 500 });
  }
}
