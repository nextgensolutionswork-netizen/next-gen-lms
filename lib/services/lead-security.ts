import type { Lead, UserProfile } from '@/types';
import { assertLeadAccess, leadScope, requireCrmActor, type LeadScope } from '@/lib/auth/lead-access';
import { createAdminClient } from '@/lib/supabase/admin';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { PROFILE_AUTH_COLUMNS, PROFILE_IDENTITY_COLUMNS } from '@/lib/db/projections';
import { store } from './data-store';

const LEAD_DETAIL_COLUMNS =
  'id, contact_id, lead_code, full_name, phone, email, interested_course_id, current_status, training_preference, lead_source, campaign, counsellor_id, demo_preference, demo_date, follow_up_date, notes, stage, created_at, updated_at, country_code, whatsapp_country_code, whatsapp_number, tenant_id, created_by, canonical_phone, external_lead_id, idempotency_key, institute_id, institute_name';

// Server callers pass only the profile returned by verified request authentication.
// Privileged queries are always tenant AND creator scoped, including writes.
export async function resolveLeadScope(actor: UserProfile): Promise<LeadScope> {
  if (typeof window !== 'undefined') throw new Error('Forbidden: Server authorization required.');
  if (isLiveSupabaseEnabled()) {
    const profile = await createAdminClient().from('profiles').select(PROFILE_AUTH_COLUMNS).eq('id', actor.id).single();
    if (profile.error || !profile.data) throw new Error('Forbidden: CRM profile unavailable.');
    actor = profile.data as UserProfile;
  }
  requireCrmActor(actor);
  if (actor.role !== 'counsellor_lead') return leadScope(actor);
  if (!isLiveSupabaseEnabled()) return leadScope(actor, localTeamMembers
    .filter(m => m.tenant_id === actor.tenant_id && m.leader_id === actor.id).map(m => m.member_id));
  const db = createAdminClient();
  const teams = await db.from('crm_teams').select('id').eq('tenant_id', actor.tenant_id!).eq('leader_id', actor.id);
  if (teams.error) throw new Error('CRM team authorization unavailable.');
  if (!teams.data?.length) return leadScope(actor);
  const members = await db.from('crm_team_members').select('member_id').eq('tenant_id', actor.tenant_id!).in('team_id', teams.data.map(t => t.id));
  if (members.error) throw new Error('CRM team authorization unavailable.');
  return leadScope(actor, (members.data || []).map(m => m.member_id));
}

// Local-only fixtures; never hydrated from client input or exposed through an API.
export const localTeamMembers: { tenant_id: string; leader_id: string; member_id: string }[] = [
  // Radhika (Counsellor Lead) manages Amulya and Sandhya
  {
    tenant_id: 'default',
    leader_id: '2983a160-0764-40c5-ab50-a41cff9f0c68',
    member_id: '987c67ef-388c-4467-90d6-4c4635398ed7',
  },
  {
    tenant_id: 'default',
    leader_id: '2983a160-0764-40c5-ab50-a41cff9f0c68',
    member_id: '3f5ba75a-ba23-4612-be74-e075a7d81f9b',
  },
];

export function scopeLeadQuery(query: any, scope: LeadScope): any {
  query = query.eq('tenant_id', scope.actor.tenant_id);
  if (scope.creatorIds === null) return query;

  if (scope.actor.role === 'counsellor') {
    return query.or(`counsellor_id.eq.${scope.actor.id},and(counsellor_id.is.null,created_by.eq.${scope.actor.id})`);
  }
  if (scope.actor.role === 'counsellor_lead' && scope.creatorIds && scope.creatorIds.length > 0) {
    const ids = scope.creatorIds.join(',');
    return query.or(`counsellor_id.in.(${ids}),and(counsellor_id.is.null,created_by.in.(${ids}))`);
  }
  return query.in('created_by', scope.creatorIds);
}

export async function authorizedLead(id: string, actor: UserProfile): Promise<Lead> {
  const scope = await resolveLeadScope(actor);
  let lead: Lead | undefined;
  if (isLiveSupabaseEnabled()) {
    const db = createAdminClient();
    const result = await scopeLeadQuery(db.from('leads').select(LEAD_DETAIL_COLUMNS).eq('id', id), scope).maybeSingle();
    if (result.error) {
      console.error('[authorizedLead] Lead lookup failed:', result.error.message);
      throw new Error('CRM lookup unavailable.');
    }
    lead = result.data;
    if (lead && (lead as any).contact_id) {
      const { data: contact } = await db
        .from('contacts')
        .select('full_name,email,phone,whatsapp_number,country_code,whatsapp_country_code,dob,current_address,highest_qualification,total_work_experience')
        .eq('id', (lead as any).contact_id)
        .maybeSingle();
      if (contact) {
        const parsedExp =
          contact.total_work_experience !== null && contact.total_work_experience !== undefined && contact.total_work_experience !== ''
            ? Number(contact.total_work_experience)
            : NaN;
        lead = {
          ...lead,
          full_name: contact.full_name || lead.full_name,
          email: contact.email ?? lead.email,
          phone: contact.phone ?? lead.phone,
          whatsapp_number: contact.whatsapp_number ?? lead.whatsapp_number,
          country_code: contact.country_code ?? lead.country_code,
          whatsapp_country_code: contact.whatsapp_country_code ?? lead.whatsapp_country_code,
          dob: contact.dob ?? lead.dob,
          address: contact.current_address ?? lead.address,
          education: contact.highest_qualification ?? lead.education,
          ...(Number.isFinite(parsedExp) ? { experience_years: parsedExp } : {}),
        };
      }
    }
  } else lead = store.leads.find(l => l.id === id);
  if (!lead) {
    console.warn('[authorizedLead] Lead missing or outside actor scope:', {
      leadId: id,
      actorId: actor.id,
      actorRole: actor.role,
      tenant: scope.actor.tenant_id,
    });
  }
  assertLeadAccess(scope, lead);
  return { ...lead };
}

export async function validateLeadAssignment(id: string | undefined, actor: UserProfile) {
  if (!id) return;
  let profile: UserProfile | undefined;
  if (isLiveSupabaseEnabled()) {
    const result = await createAdminClient().from('profiles').select(PROFILE_IDENTITY_COLUMNS).eq('id', id).eq('tenant_id', actor.tenant_id!).maybeSingle();
    if (result.error) throw new Error('CRM assignment lookup unavailable.');
    profile = result.data as UserProfile;
  } else profile = store.users.find(u => u.id === id);
  if (!profile || profile.is_active === false || (profile.tenant_id || 'default') !== actor.tenant_id || !['super_admin','admin','counsellor','counsellor_lead'].includes(profile.role)) {
    throw new Error('Forbidden: Invalid salesperson assignment.');
  }
}

export async function teamCreators(teamId: string, scope: LeadScope): Promise<string[]> {
  if (!isLiveSupabaseEnabled()) return [];
  const db = createAdminClient();
  let query = db.from('crm_teams').select('id,leader_id').eq('tenant_id', scope.actor.tenant_id!).eq('id', teamId);
  if (scope.creatorIds) query = query.eq('leader_id', scope.actor.id);
  const team = await query.maybeSingle();
  if (team.error) throw new Error('CRM team lookup unavailable.');
  if (!team.data) return [];
  const members = await db.from('crm_team_members').select('member_id').eq('tenant_id', scope.actor.tenant_id!).eq('team_id', teamId);
  if (members.error) throw new Error('CRM team lookup unavailable.');
  return [team.data.leader_id, ...(members.data || []).map(m => m.member_id)];
}
