import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import { DOUBT_COUNT_COLUMNS, DOUBT_LIST_COLUMNS, DOUBT_MESSAGE_COLUMNS } from '@/lib/db/projections';
import {
  canActorAccessTicket,
  computeTicketSummary,
  extractModuleLabel,
  getAuthorizedConsultantStudentIds,
  normalizeTicketRecord,
  resolveTicketTenantMap,
} from '@/lib/services/ticketing-service';
import type { StudentDoubt } from '@/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const TICKETING_PORTAL_ROLES = ['super_admin', 'admin', 'consultant'] as const;

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateApiRequest(req, {
      allowedRoles: [...TICKETING_PORTAL_ROLES],
    });
    if (auth.errorResponse) return auth.errorResponse;

    const { searchParams } = req.nextUrl;
    const countOnly = searchParams.get('count_only') === 'true';
    const search = searchParams.get('search')?.trim().toLowerCase() || '';
    const courseFilter = searchParams.get('course_id')?.trim() || '';
    const moduleFilter = searchParams.get('module')?.trim() || '';
    const categoryFilter = searchParams.get('category')?.trim() || '';
    const issueTypeFilter = searchParams.get('issue_type')?.trim() || '';
    const priorityFilter = searchParams.get('priority')?.trim() || '';
    const statusFilter = searchParams.get('status')?.trim() || '';
    const dateFrom = searchParams.get('date_from')?.trim() || '';
    const dateTo = searchParams.get('date_to')?.trim() || '';

    const authorizedStudentIds = await getAuthorizedConsultantStudentIds(auth.user);

    let allScopedTickets: StudentDoubt[] = [];

    if (isLiveSupabaseEnabled()) {
      const db = createAdminClient();
      const studentIdList = Array.from(authorizedStudentIds);

      const loadScopedRows = async (projection: string): Promise<any[]> => {
        if (auth.user.role !== 'consultant') {
          const { data, error } = await db
            .from('student_doubts')
            .select(projection)
            .order('updated_at', { ascending: false });
          if (error) throw new Error(error.message || 'Failed to load tickets.');
          return data || [];
        }

        if (studentIdList.length === 0) {
          const { data, error } = await db
            .from('student_doubts')
            .select(projection)
            .eq('assigned_to_id', auth.user.id)
            .order('updated_at', { ascending: false });
          if (error) throw new Error(error.message || 'Failed to load tickets.');
          return data || [];
        }

        // Push consultant scope filter into PostgreSQL to avoid scanning unrelated tickets.
        // Chunk large student ID lists to stay safely under PostgREST URL length limits.
        const CHUNK_SIZE = 100;
        const queries: Array<PromiseLike<{ data: any[] | null; error: any }>> = [
          db
            .from('student_doubts')
            .select(projection)
            .eq('assigned_to_id', auth.user.id)
            .order('updated_at', { ascending: false }),
        ];
        for (let i = 0; i < studentIdList.length; i += CHUNK_SIZE) {
          const chunk = studentIdList.slice(i, i + CHUNK_SIZE);
          queries.push(
            db
              .from('student_doubts')
              .select(projection)
              .in('student_id', chunk)
              .order('updated_at', { ascending: false })
          );
        }

        const results = await Promise.all(queries);
        const byId = new Map<string, any>();
        for (const res of results) {
          if (res.error) throw new Error(res.error.message || 'Failed to load tickets.');
          for (const row of res.data || []) {
            if (row?.id && !byId.has(row.id)) {
              byId.set(row.id, row);
            }
          }
        }
        return Array.from(byId.values()).sort(
          (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
        );
      };

      if (countOnly) {
        // Fast path for count_only: fetch only count columns first (no nested doubt_messages join).
        const rawTickets = await loadScopedRows(DOUBT_COUNT_COLUMNS);
        const tenantMap = await resolveTicketTenantMap(rawTickets.map((t) => t.student_id));
        const scopedRaw = rawTickets.filter((t) =>
          canActorAccessTicket(
            auth.user,
            t,
            authorizedStudentIds,
            (t as any).tenant_id || tenantMap.get(String(t.student_id)) || null
          )
        );

        // Only query doubt_messages for active tickets that already have consultant_read_at set;
        // Closed/Resolved tickets are never unread and tickets without consultant_read_at are always unread.
        const needsMessageCheckIds = scopedRaw
          .filter(
            (t) =>
              t.status !== 'Closed' &&
              t.status !== 'Resolved' &&
              Boolean(t.consultant_read_at)
          )
          .map((t) => String(t.id));

        const messagesByDoubtId = new Map<string, Array<{ sender_role: string; created_at: string }>>();
        if (needsMessageCheckIds.length > 0) {
          const MSG_CHUNK = 100;
          const msgQueries: Array<PromiseLike<{ data: any[] | null; error: any }>> = [];
          for (let i = 0; i < needsMessageCheckIds.length; i += MSG_CHUNK) {
            msgQueries.push(
              db
                .from('doubt_messages')
                .select('doubt_id, sender_role, created_at')
                .in('doubt_id', needsMessageCheckIds.slice(i, i + MSG_CHUNK))
                .order('created_at', { ascending: true })
            );
          }
          const msgResults = await Promise.all(msgQueries);
          for (const mr of msgResults) {
            if (mr.error) throw new Error(mr.error.message || 'Failed to load ticket messages.');
            for (const msg of mr.data || []) {
              const key = String(msg.doubt_id);
              const list = messagesByDoubtId.get(key) || [];
              list.push({ sender_role: msg.sender_role, created_at: msg.created_at });
              messagesByDoubtId.set(key, list);
            }
          }
        }

        allScopedTickets = scopedRaw.map((t) =>
          normalizeTicketRecord({
            ...t,
            messages: messagesByDoubtId.get(String(t.id)) || [],
          })
        );
      } else {
        const selectProjection = `${DOUBT_LIST_COLUMNS}, messages:doubt_messages(${DOUBT_MESSAGE_COLUMNS})`;
        const rawTickets = await loadScopedRows(selectProjection);
        const tenantMap = await resolveTicketTenantMap(rawTickets.map((t) => t.student_id));
        allScopedTickets = rawTickets
          .map(normalizeTicketRecord)
          .filter((t) =>
            canActorAccessTicket(
              auth.user,
              t,
              authorizedStudentIds,
              (t as any).tenant_id || tenantMap.get(String(t.student_id)) || null
            )
          );
      }
    } else {
      const normalized = (store.doubts || []).map(normalizeTicketRecord);
      const tenantMap = await resolveTicketTenantMap(normalized.map((t) => t.student_id));
      allScopedTickets = normalized
        .filter((t) =>
          canActorAccessTicket(
            auth.user,
            t,
            authorizedStudentIds,
            (t as any).tenant_id || tenantMap.get(String(t.student_id)) || null
          )
        )
        .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
    }

    const summary = computeTicketSummary(allScopedTickets);

    if (countOnly) {
      return NextResponse.json(
        {
          success: true,
          unreadCount: summary.unread,
          summary,
        },
        { headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    // Build filter facets from all scoped tickets before applying active filters
    const courseOptionsMap = new Map<string, string>();
    const moduleOptionsSet = new Set<string>();

    for (const t of allScopedTickets) {
      const cid = t.course_id || t.course_name;
      if (cid && t.course_name) {
        courseOptionsMap.set(cid, t.course_name);
      }
      const mod = extractModuleLabel(t);
      if (mod) moduleOptionsSet.add(mod);
    }

    const filtered = allScopedTickets.filter((t) => {
      if (search) {
        const hay = [
          t.ticket_number,
          t.student_name,
          t.admission_number,
          t.student_id,
          t.title,
          t.course_name,
          t.sap_tcode || '',
          t.module_name || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }

      if (courseFilter && courseFilter !== 'All') {
        if (t.course_id !== courseFilter && t.course_name !== courseFilter) return false;
      }

      if (moduleFilter && moduleFilter !== 'All') {
        const mod = extractModuleLabel(t).toLowerCase();
        if (mod !== moduleFilter.toLowerCase() && !(t.sap_tcode || '').toLowerCase().includes(moduleFilter.toLowerCase())) {
          return false;
        }
      }

      if (categoryFilter && categoryFilter !== 'All' && t.category !== categoryFilter) {
        return false;
      }

      if (issueTypeFilter && issueTypeFilter !== 'All') {
        if ((t.title || '').trim().toLowerCase() !== issueTypeFilter.toLowerCase()) {
          return false;
        }
      }

      if (priorityFilter && priorityFilter !== 'All') {
        if (priorityFilter === 'High') {
          if (t.priority !== 'High' && t.priority !== 'Urgent') return false;
        } else if (t.priority !== priorityFilter) {
          return false;
        }
      }

      if (statusFilter && statusFilter !== 'All') {
        if (statusFilter === 'Open') {
          if (t.status !== 'Open' && t.status !== 'Assigned') return false;
        } else if (t.status !== statusFilter) {
          return false;
        }
      }

      if (dateFrom) {
        const createdTime = new Date(t.created_at).getTime();
        const fromTime = new Date(`${dateFrom}T00:00:00`).getTime();
        if (Number.isFinite(fromTime) && createdTime < fromTime) return false;
      }

      if (dateTo) {
        const createdTime = new Date(t.created_at).getTime();
        const toTime = new Date(`${dateTo}T23:59:59.999`).getTime();
        if (Number.isFinite(toTime) && createdTime > toTime) return false;
      }

      return true;
    });

    const rawPage = searchParams.get('page');
    const rawPageSize = searchParams.get('pageSize') ?? searchParams.get('page_size');
    const usePagination = rawPage !== null || rawPageSize !== null;
    const total = filtered.length;
    let responseTickets = filtered;
    let pagination: { page: number; pageSize: number; total: number; totalPages: number } | undefined;

    if (usePagination) {
      const pageSize = Math.min(200, Math.max(1, Number.parseInt(rawPageSize || '25', 10) || 25));
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(totalPages, Math.max(1, Number.parseInt(rawPage || '1', 10) || 1));
      const start = (page - 1) * pageSize;
      responseTickets = filtered.slice(start, start + pageSize);
      pagination = { page, pageSize, total, totalPages };
    }

    return NextResponse.json(
      {
        success: true,
        tickets: responseTickets,
        summary,
        ...(pagination ? { pagination } : {}),
        facets: {
          courses: Array.from(courseOptionsMap.entries()).map(([id, name]) => ({ id, name })),
          modules: Array.from(moduleOptionsSet).sort(),
        },
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Unable to load tickets.' },
      { status: 500 }
    );
  }
}
