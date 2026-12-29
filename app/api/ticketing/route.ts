import { NextRequest, NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/auth/server-session';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { store } from '@/lib/services/data-store';
import {
  canActorAccessTicket,
  computeTicketSummary,
  extractModuleLabel,
  getAuthorizedConsultantStudentIds,
  normalizeTicketRecord,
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
      const selectColumns = countOnly
        ? 'student_id, assigned_to_id, status, priority, consultant_read_at, updated_at, messages:doubt_messages(sender_role, created_at)'
        : '*, messages:doubt_messages(*)';

      if (auth.user.role === 'consultant' && studentIdList.length === 0) {
        // Still check if any tickets are directly assigned to this consultant
        const baseQuery = db
          .from('student_doubts')
          .select(selectColumns)
          .eq('assigned_to_id', auth.user.id);
        const { data, error } = countOnly
          ? await baseQuery
          : await baseQuery.order('updated_at', { ascending: false });

        if (error) throw new Error(error.message || 'Failed to load tickets.');
        allScopedTickets = (data || []).map(normalizeTicketRecord);
      } else {
        const baseQuery = db.from('student_doubts').select(selectColumns);
        const { data, error } = countOnly
          ? await baseQuery
          : await baseQuery.order('updated_at', { ascending: false });

        if (error) throw new Error(error.message || 'Failed to load tickets.');

        allScopedTickets = (data || [])
          .map(normalizeTicketRecord)
          .filter((t) => canActorAccessTicket(auth.user, t, authorizedStudentIds));
      }

      // Hydrate live student_name from students/contacts since student_doubts.student_name is normalized away
      const ticketStudentIds = Array.from(
        new Set(allScopedTickets.map((t) => t.student_id).filter(Boolean))
      );
      if (!countOnly && ticketStudentIds.length > 0) {
        const { data: stuRows } = await db
          .from('students')
          .select('id, full_name, contact_id')
          .in('id', ticketStudentIds);
        const stuList = Array.isArray(stuRows) ? stuRows : [];
        const stuById = new Map<string, any>(stuList.map((s: any) => [String(s.id), s]));
        const contactIds = Array.from(
          new Set(stuList.map((s: any) => s.contact_id).filter(Boolean))
        ) as string[];
        const contactNameById = new Map<string, string>();
        if (contactIds.length > 0) {
          const { data: cRows } = await db
            .from('contacts')
            .select('id, full_name')
            .in('id', contactIds);
          for (const c of cRows || []) {
            if (c?.id && c?.full_name) contactNameById.set(String(c.id), String(c.full_name));
          }
        }
        allScopedTickets = allScopedTickets.map((t) => {
          const stu = t.student_id ? stuById.get(String(t.student_id)) : undefined;
          const liveName =
            (stu?.contact_id ? contactNameById.get(String(stu.contact_id)) : undefined) ||
            stu?.full_name ||
            t.student_name ||
            'Student';
          return { ...t, student_name: liveName };
        });
      }
    } else {
      allScopedTickets = (store.doubts || [])
        .map(normalizeTicketRecord)
        .filter((t) => canActorAccessTicket(auth.user, t, authorizedStudentIds))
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

    return NextResponse.json(
      {
        success: true,
        tickets: filtered,
        summary,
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
