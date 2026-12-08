import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { queryAllAuditLogsForExport } from '@/lib/services/audit-query-service';
import { buildAuditCsv } from '@/lib/services/audit-normalizer';
import { recordAuditLog } from '@/lib/services/audit-service';
import { tenantId } from '@/lib/auth/tenant';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: ['super_admin', 'admin'],
      requiredPermission: 'audit:read',
    });
    if (auth.errorResponse) {
      return auth.errorResponse;
    }
    const actor = auth.user;
    const sp = req.nextUrl.searchParams;
    const mode = sp.get('mode') === 'all' ? 'all' : 'filtered';
    const sortParam = sp.get('sort') === 'oldest' ? 'oldest' : 'newest';

    const filters =
      mode === 'all'
        ? { sort: sortParam as 'newest' | 'oldest' }
        : {
            sort: sortParam as 'newest' | 'oldest',
            module: sp.get('module') || undefined,
            action: sp.get('action') || undefined,
            user: sp.get('user') || undefined,
            role: sp.get('role') || undefined,
            instituteId: sp.get('institute_id') || undefined,
            recordId: sp.get('record_id') || undefined,
            search: sp.get('q') || sp.get('search') || undefined,
            startDate: sp.get('start_date') || undefined,
            endDate: sp.get('end_date') || undefined,
          };

    const logs = await queryAllAuditLogsForExport(filters, actor);
    const csv = buildAuditCsv(logs);

    // Record the export action in the audit trail (non-blocking if offline)
    await recordAuditLog({
      tenant_id: tenantId(actor),
      user_id: actor.id,
      user_name: actor.full_name || actor.email || 'Admin',
      user_role: actor.role,
      action: 'AUDIT_TRAIL_EXPORTED',
      module: 'SECURITY',
      record_id: `export-${Date.now()}`,
      old_value: undefined,
      new_value: {
        mode,
        exported_rows: logs.length,
        filters: mode === 'filtered' ? filters : { scope: 'all' },
      },
      ip_address: req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '127.0.0.1',
    }).catch(() => {});

    const dateTag = new Date().toISOString().slice(0, 10);
    const filename =
      mode === 'all'
        ? `full_system_audit_trail_${dateTag}.csv`
        : `filtered_audit_logs_${dateTag}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Export-Row-Count': String(logs.length),
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error: err.message || 'Failed to export audit trail',
      },
      { status: 500 }
    );
  }
}
