import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { store } from '@/lib/services/data-store';
import { POST as leadsPost } from '@/app/api/crm/leads/route';
import {
  convertLeadToAdmission,
  updateLeadDetails,
} from '@/lib/services/crm-service';
import { createBatch, updateBatch } from '@/lib/services/academics-service';
import {
  ASSIGNED_BATCH_TIMING_OPTIONS,
  filterBatchesByCourseAndInstitute,
  mapLeadStatusToEmployment,
  parseLeadExperienceYears,
  resolveBatchTimingPreset,
} from '@/lib/utils/batch-slots';
import { formatDateDdMmYyyy } from '@/lib/utils/formatters';
import {
  AUTH_COOKIE_NAME,
  AUTH_SIG_COOKIE_NAME,
  generateAuthCookieSignature,
  getAuthCookieSecret,
} from '@/lib/security/auth-cookie';
import type { AuditLog, Batch, Lead, UserProfile } from '@/types';

async function makeAuthedLeadsPost(actor: UserProfile, body: Record<string, unknown>) {
  const payload = encodeURIComponent(JSON.stringify(actor));
  const sig = await generateAuthCookieSignature(payload, getAuthCookieSecret());
  return new NextRequest('http://localhost:3000/api/crm/leads', {
    method: 'POST',
    headers: {
      cookie: `${AUTH_COOKIE_NAME}=${payload}; ${AUTH_SIG_COOKIE_NAME}=${sig}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

describe('CRM Lead, Admissions & Batch Assignment Enhancements', () => {
  let initialLeads: Lead[];
  let initialUsers: UserProfile[];
  let initialBatches: Batch[];
  let initialAudits: AuditLog[];

  const counsellor1: UserProfile = {
    id: '00000000-0000-4000-a000-000000000201',
    tenant_id: 'default',
    email: 'sales1@test.local',
    full_name: 'Sales Rep One',
    role: 'counsellor',
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  const counsellor2: UserProfile = {
    id: '00000000-0000-4000-a000-000000000202',
    tenant_id: 'default',
    email: 'sales2@test.local',
    full_name: 'Sales Rep Two',
    role: 'counsellor',
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  const adminUser: UserProfile = {
    id: '00000000-0000-4000-a000-000000000200',
    tenant_id: 'default',
    email: 'admin.enh@test.local',
    full_name: 'Admin Manager',
    role: 'admin',
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  };

  beforeEach(() => {
    initialLeads = JSON.parse(JSON.stringify(store.leads || []));
    initialUsers = JSON.parse(JSON.stringify(store.users || []));
    initialBatches = JSON.parse(JSON.stringify(store.batches || []));
    initialAudits = JSON.parse(JSON.stringify(store.auditLogs || []));
    store.users = [...initialUsers, counsellor1, counsellor2, adminUser];
  });

  afterEach(() => {
    store.leads = initialLeads;
    store.users = initialUsers;
    store.batches = initialBatches;
    store.auditLogs = initialAudits;
  });

  it('auto-populates Assigned Sales for logged-in counsellor, blocks cross-assignment (403), and audits admin reassignment', async () => {
    // 1. Counsellor creates lead without counsellor_id -> auto-assigned to counsellor1
    const res1 = await leadsPost(
      await makeAuthedLeadsPost(counsellor1, {
        full_name: 'Counsellor Owned Lead',
        phone: '9876511101',
        email: 'owned@example.com',
        experience: '0–2 Years',
        experience_years: 1,
        stage: 'New',
        allowDuplicate: true,
      })
    );
    const json1 = await res1.json();
    expect(res1.status).toBe(200);
    expect(json1.lead.counsellor_id).toBe(counsellor1.id);

    // 2. Counsellor attempts to assign lead to counsellor2 -> 403 Forbidden
    const res2 = await leadsPost(
      await makeAuthedLeadsPost(counsellor1, {
        full_name: 'Forbidden Assign Lead',
        phone: '9876511102',
        email: 'forbidden@example.com',
        experience: 'Fresher',
        experience_years: 0,
        counsellor_id: counsellor2.id,
        stage: 'New',
        allowDuplicate: true,
      })
    );
    expect(res2.status).toBe(403);

    // 3. Authorized admin reassigns lead to counsellor2 -> recorded in Audit Trail
    const updated = await updateLeadDetails(
      json1.lead.id,
      { counsellor_id: counsellor2.id },
      adminUser.id,
      adminUser
    );
    expect(updated.counsellor_id).toBe(counsellor2.id);
    const reassignAudit = store.auditLogs.find(
      (l) => l.action === 'LEAD_REASSIGNED' && l.record_id === json1.lead.id
    );
    expect(reassignAudit).toBeTruthy();
    expect(reassignAudit?.old_value?.counsellor_id).toBe(counsellor1.id);
    expect(reassignAudit?.new_value?.counsellor_id).toBe(counsellor2.id);
  });

  it('maps Date of Birth, Address, and Experience from Lead to Admission, formats DOB as DD-MM-YYYY, and never invents default DOB', async () => {
    const res = await leadsPost(
      await makeAuthedLeadsPost(counsellor1, {
        full_name: 'Mapping Verification Lead',
        phone: '9876511103',
        email: 'mapping@example.com',
        current_status: 'Working Professional',
        experience: '2–5 Years',
        dob: '1996-03-14',
        address: 'Hitec City, Hyderabad',
        education: 'B.Tech ECE',
        stage: 'Interested',
        allowDuplicate: true,
      })
    );
    const { lead } = await res.json();
    expect(res.status).toBe(200);

    const { admissionPrefill } = convertLeadToAdmission(lead.id, counsellor1);
    expect(admissionPrefill.dob).toBe('1996-03-14');
    expect(admissionPrefill.address).toBe('Hitec City, Hyderabad');
    expect(admissionPrefill.experience_years).toBe(3);
    expect(admissionPrefill.counsellor_id).toBe(counsellor1.id);
    expect(formatDateDdMmYyyy(admissionPrefill.dob)).toBe('14-03-1996');

    // When DOB is unavailable on lead, no artificial default date is invented
    const resNoDob = await leadsPost(
      await makeAuthedLeadsPost(counsellor1, {
        full_name: 'No Dob Lead',
        phone: '9876511104',
        email: 'nodob@example.com',
        current_status: 'Fresher',
        experience: 'Fresher',
        stage: 'Interested',
        allowDuplicate: true,
      })
    );
    const { lead: leadNoDob } = await resNoDob.json();
    const { admissionPrefill: prefillNoDob } = convertLeadToAdmission(leadNoDob.id, counsellor1);
    expect(prefillNoDob.dob).toBe('');
    expect(formatDateDdMmYyyy(prefillNoDob.dob)).toBe('—');

    expect(parseLeadExperienceYears('Fresher', undefined)).toBe(0);
    expect(parseLeadExperienceYears('5+ Years', undefined)).toBe(5);
    expect(mapLeadStatusToEmployment('Fresher', 0)).toBe('Student');
    expect(mapLeadStatusToEmployment('Career Gap', 2)).toBe('Career Gap');
  });

  it('provides all Assigned Batch timing options including 2 PM, filters by course/institute, prevents duplicates, and audits batch changes', async () => {
    expect(ASSIGNED_BATCH_TIMING_OPTIONS.map((o) => o.value)).toEqual([
      'Personal Training — Default',
      '9 AM',
      '10 AM',
      '11 AM',
      '12 PM',
      '2 PM',
      '3 PM',
      '4 PM',
    ]);

    const pt = resolveBatchTimingPreset('Personal Training — Default');
    expect(pt.isPersonalTraining).toBe(true);
    expect(pt.startTime).toBe('06:00');
    expect(pt.endTime).toBe('22:00');

    const slot4pm = resolveBatchTimingPreset('4 PM');
    expect(slot4pm.startTime).toBe('16:00');
    expect(slot4pm.endTime).toBe('17:00');

    const courseId = store.courses[0]?.id;
    expect(courseId).toBeTruthy();

    const created = await createBatch({
      batch_code: 'BTC-4PM-DEC26-TEST',
      batch_name: '4PM DEC 26 TEST',
      course_id: courseId,
      trainer_id: adminUser.id,
      training_mode: 'Online',
      start_date: '2026-12-10',
      end_date: '2027-02-10',
      start_time: slot4pm.startTime,
      end_time: slot4pm.endTime,
      days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
      maximum_capacity: 25,
      status: 'Upcoming',
    });

    // Duplicate batch name for same course must be rejected
    await expect(
      createBatch({
        batch_code: 'BTC-4PM-DEC26-DUP',
        batch_name: '4PM DEC 26 TEST',
        course_id: courseId,
        trainer_id: adminUser.id,
        training_mode: 'Online',
        start_date: '2026-12-10',
        end_date: '2027-02-10',
        start_time: '16:00',
        end_time: '17:00',
        days: ['Monday'],
        maximum_capacity: 25,
        status: 'Upcoming',
      })
    ).rejects.toThrow(/already exists/i);

    await updateBatch(created.id, { start_time: '15:00', end_time: '16:00' });

    const filtered = filterBatchesByCourseAndInstitute(store.batches, courseId, null);
    expect(filtered.some((b) => b.id === created.id)).toBe(true);

    const actions = store.auditLogs.map((l) => l.action);
    expect(actions).toContain('BATCH_CREATED');
    expect(actions).toContain('BATCH_UPDATED');
  });
});
