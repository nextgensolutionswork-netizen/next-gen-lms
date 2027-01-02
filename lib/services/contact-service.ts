import type { SupabaseClient } from '@supabase/supabase-js';

export interface ContactPatch {
  full_name?: string;
  email?: string | null;
  phone?: string | null;
  alternate_phone?: string | null;
  whatsapp_same_as_mobile?: boolean;
  whatsapp_number?: string | null;
  country_code?: string | null;
  whatsapp_country_code?: string | null;
  dob?: string | null;
  gender?: string | null;
  current_address?: string | null;
  current_city?: string | null;
  state?: string | null;
  native_place?: string | null;
  highest_qualification?: string | null;
  year_of_passing?: string | null;
  percentage_or_cgpa?: string | null;
  current_employment_status?: string | null;
  total_work_experience?: string | null;
  current_or_last_company?: string | null;
  domain_experience?: string | null;
  career_gap_duration?: string | null;
  photo_url?: string | null;
}

export const CONTACT_COLUMNS =
  'id, tenant_id, full_name, email, phone, alternate_phone, whatsapp_same_as_mobile, whatsapp_number, country_code, whatsapp_country_code, dob, gender, current_address, current_city, state, native_place, highest_qualification, year_of_passing, percentage_or_cgpa, current_employment_status, total_work_experience, current_or_last_company, domain_experience, career_gap_duration, photo_url, created_at, updated_at' as const;

function cleanPatch(patch: ContactPatch): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, val] of Object.entries(patch)) {
    if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Create a new canonical contact row in `public.contacts`.
 * Returns the created `contact_id`, or `null` if insert failed.
 */
export async function createContactRecord(
  db: SupabaseClient,
  tenantId: string,
  payload: ContactPatch & { full_name: string }
): Promise<string | null> {
  const now = new Date().toISOString();
  const row = {
    tenant_id: tenantId || 'default',
    ...cleanPatch(payload),
    full_name: (payload.full_name || 'Unknown').trim(),
    created_at: now,
    updated_at: now,
  };
  try {
    const { data, error } = await db
      .from('contacts')
      .insert(row)
      .select('id')
      .single();
    if (error || !data?.id) {
      console.warn('[ContactService] createContactRecord warning:', error?.message);
      return null;
    }
    return data.id as string;
  } catch (err: any) {
    console.warn('[ContactService] createContactRecord exception:', err?.message || err);
    return null;
  }
}

/**
 * Resolve `contact_id` from a student, admission, or lead record.
 */
export async function resolveContactId(
  db: SupabaseClient,
  refs: { contactId?: string | null; studentId?: string | null; admissionId?: string | null; leadId?: string | null }
): Promise<string | null> {
  if (refs.contactId) return refs.contactId;

  if (refs.studentId) {
    const { data } = await db
      .from('students')
      .select('contact_id, admission_id')
      .eq('id', refs.studentId)
      .maybeSingle();
    if (data?.contact_id) return data.contact_id as string;
    if (data?.admission_id && !refs.admissionId) {
      refs = { ...refs, admissionId: data.admission_id };
    }
  }

  if (refs.admissionId) {
    const { data } = await db
      .from('admissions')
      .select('contact_id, lead_id')
      .eq('id', refs.admissionId)
      .maybeSingle();
    if (data?.contact_id) return data.contact_id as string;
    if (data?.lead_id && !refs.leadId) {
      refs = { ...refs, leadId: data.lead_id };
    }
  }

  if (refs.leadId) {
    const { data } = await db
      .from('leads')
      .select('contact_id')
      .eq('id', refs.leadId)
      .maybeSingle();
    if (data?.contact_id) return data.contact_id as string;
  }

  return null;
}

/**
 * Update the canonical `public.contacts` row for a linked student/admission/lead.
 */
export async function updateCanonicalContact(
  db: SupabaseClient,
  refs: { contactId?: string | null; studentId?: string | null; admissionId?: string | null; leadId?: string | null },
  patch: ContactPatch
): Promise<string | null> {
  const payload = cleanPatch(patch);
  if (Object.keys(payload).length === 0) return null;

  const contactId = await resolveContactId(db, refs);
  if (!contactId) return null;

  payload.updated_at = new Date().toISOString();
  const { error } = await db
    .from('contacts')
    .update(payload)
    .eq('id', contactId);
  if (error) {
    console.warn('[ContactService] updateCanonicalContact warning:', error.message);
  }
  return contactId;
}

/**
 * Fetch a single canonical contact row by id.
 */
export async function fetchContactById(
  db: SupabaseClient,
  contactId: string
): Promise<Record<string, any> | null> {
  if (!contactId) return null;
  const { data, error } = await db
    .from('contacts')
    .select(CONTACT_COLUMNS)
    .eq('id', contactId)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}
