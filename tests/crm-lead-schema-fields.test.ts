import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { store } from '@/lib/services/data-store';
import {
  createLead,
  updateLeadDetails,
  convertLeadToAdmission,
} from '@/lib/services/crm-service';
import type { Lead, UserProfile } from '@/types';

describe('CRM Lead Schema Fields (address, dob, education)', () => {
  let initialLeads: Lead[];
  let initialUsers: UserProfile[];
  const adminId = '00000000-0000-4000-a000-000000000099';
  let adminActor: UserProfile;

  beforeEach(() => {
    initialLeads = JSON.parse(JSON.stringify(store.leads || []));
    initialUsers = JSON.parse(JSON.stringify(store.users || []));
    adminActor = {
      id: adminId,
      tenant_id: 'default',
      full_name: 'CRM Admin Test',
      email: 'crm.admin.test@example.com',
      role: 'admin',
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (!store.users.some((u) => u.id === adminId)) {
      store.users.push(adminActor);
    }
  });

  afterEach(() => {
    store.leads = initialLeads;
    store.users = initialUsers;
  });

  it('creates a lead with optional residential address, dob, and education', async () => {
    const lead = await createLead(
      {
        full_name: 'Ananya Rao',
        phone: '9876500111',
        email: 'ananya.rao@example.com',
        experience: '0–2 Years',
        experience_years: 1,
        dob: '1999-04-12',
        address: 'Flat 302, Silicon Hills, Hyderabad',
        education: 'B.Tech CSE',
        stage: 'New',
        allowDuplicate: true,
      },
      adminActor
    );

    expect(lead.address).toBe('Flat 302, Silicon Hills, Hyderabad');
    expect(lead.dob).toBe('1999-04-12');
    expect(lead.education).toBe('B.Tech CSE');
  });

  it('creates a lead without residential address or dob (optional fields)', async () => {
    const lead = await createLead(
      {
        full_name: 'Vikram Singh',
        phone: '9876500222',
        email: 'vikram.singh@example.com',
        experience: 'Fresher',
        experience_years: 0,
        stage: 'New',
        allowDuplicate: true,
      },
      adminActor
    );

    expect(lead.address).toBeUndefined();
    expect(lead.dob).toBeUndefined();
    expect(lead.education).toBeUndefined();
  });

  it('rejects invalid dob on lead creation', async () => {
    await expect(
      createLead(
        {
          full_name: 'Invalid Dob Lead',
          phone: '9876500333',
          email: 'invalid.dob@example.com',
          experience: 'Fresher',
          experience_years: 0,
          dob: 'not-a-valid-date',
          stage: 'New',
          allowDuplicate: true,
        },
        adminActor
      )
    ).rejects.toThrow(/date of birth/i);
  });

  it('edits existing lead address and dob, and allows clearing them', async () => {
    const created = await createLead(
      {
        full_name: 'Meera Nair',
        phone: '9876500444',
        email: 'meera.nair@example.com',
        experience: '2–5 Years',
        experience_years: 3,
        dob: '1997-08-20',
        address: 'Indiranagar, Bengaluru',
        stage: 'New',
        allowDuplicate: true,
      },
      adminActor
    );

    const updated = await updateLeadDetails(
      created.id,
      {
        address: 'Koramangala, Bengaluru',
        dob: '1997-08-21',
      },
      adminActor.id,
      adminActor
    );

    expect(updated.address).toBe('Koramangala, Bengaluru');
    expect(updated.dob).toBe('1997-08-21');

    const cleared = await updateLeadDetails(
      created.id,
      {
        address: '',
        dob: '',
      },
      adminActor.id,
      adminActor
    );

    expect(cleared.address).toBeUndefined();
    expect(cleared.dob).toBeUndefined();
  });

  it('prefills address, dob, and education when converting lead to admission', async () => {
    const created = await createLead(
      {
        full_name: 'Rohan Kulkarni',
        phone: '9876500555',
        email: 'rohan.k@example.com',
        experience: '0–2 Years',
        experience_years: 1,
        dob: '1998-11-05',
        address: 'Baner Road, Pune',
        education: 'MBA Finance',
        stage: 'Interested',
        allowDuplicate: true,
      },
      adminActor
    );

    const { admissionPrefill } = convertLeadToAdmission(created.id, adminActor);
    expect(admissionPrefill.dob).toBe('1998-11-05');
    expect(admissionPrefill.address).toBe('Baner Road, Pune');
    expect(admissionPrefill.education).toBe('MBA Finance');
  });
});
