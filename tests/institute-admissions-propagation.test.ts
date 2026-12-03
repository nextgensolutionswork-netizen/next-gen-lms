import { describe, it, expect, beforeEach } from 'vitest';
import { store } from '@/lib/services/data-store';
import { createAdmissionWorkflow } from '@/lib/services/admission-service';
import { feeWorkflowService } from '@/lib/services/fee-workflow-service';
import { visibleWorkflowSnapshot } from '@/lib/services/payment-workflow-state';
import { classifyLeadConversion } from '@/lib/services/crm-service';
import { filterAdmissions } from '@/lib/services/admissions-loading-state';
import { matchesInstituteFilter } from '@/components/ui/institute-filter-dropdown';
import { DEFAULT_INSTITUTES } from '@/lib/constants/institutes';
import type { Admission, Lead, UserProfile } from '@/types';

describe('Institute Propagation, Vineethaa Admissions Visibility & CRM Conversion Integrity', () => {
  beforeEach(() => {
    store.hydrateFromDisk();
  });

  const makeCounsellor = (id: string, name: string, email: string, overrides: Partial<UserProfile> = {}): UserProfile => ({
    id,
    full_name: name,
    email,
    role: 'counsellor',
    tenant_id: 'default',
    institute_id: 'inst-myerp-hub',
    allowed_institutes: ['inst-myerp-hub'],
    is_active: true,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...overrides,
  });

  it('propagates institute_id and institute_name through Lead -> Admission -> Student -> FeeAccount -> Payment -> Receipt for MyERP Hub, NextGen, and Tecopad', async () => {
    const counsellor = makeCounsellor('7ead8be8-7101-4a59-bec6-7a01a1c98f09', 'Vineethaa', 'vineethaa.myerp@gmail.com', { tenant_wide_access: true });
    store.users = [
      ...store.users.filter((u) => u.id !== counsellor.id),
      counsellor,
    ];
    const accountant = store.users.find((u) => u.role === 'accountant' && u.is_active !== false && (u.tenant_id || 'default') === 'default')!;
    const course = store.courses[0];

    for (const inst of DEFAULT_INSTITUTES) {
      const leadId = `lead-${inst.id}-${Date.now()}`;
      const lead: Lead = {
        id: leadId,
        tenant_id: 'default',
        lead_code: `LD-${inst.code}`,
        full_name: `Candidate ${inst.name}`,
        phone: `+91 98765 ${String(Math.floor(10000 + Math.random() * 89999))}`,
        email: `candidate.${inst.id}.${Date.now()}@example.com`,
        stage: 'Interested',
        lead_source: 'Website',
        training_preference: 'Online',
        current_status: 'Working Professional',
        counsellor_id: counsellor.id,
        created_by: counsellor.id,
        institute_id: inst.id,
        institute_name: inst.name,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      store.leads.unshift(lead);

      const created = await createAdmissionWorkflow(
        {
          student_name: lead.full_name,
          phone: lead.phone,
          email: lead.email!,
          dob: '1998-01-15',
          gender: 'Female',
          address: '101 Main St',
          city: 'Hyderabad',
          state: 'Telangana',
          education: 'B.Tech',
          experience_years: 2,
          current_employment_status: 'Employed',
          course_id: course.id,
          training_mode: 'Online',
          admission_date: '2026-12-01',
          course_fee: course.price,
          discount: 0,
          payment_plan: 'Full Payment',
          counsellor_id: counsellor.id,
          lead_id: leadId,
          // Deliberately omit input.institute_id/name to verify fallback from linkedLead
        },
        counsellor.id
      );

      expect(created.admission.institute_id).toBe(inst.id);
      expect(created.admission.institute_name).toBe(inst.name);

      const student = store.students.find((s) => s.id === created.admission.student_id);
      expect(student?.institute_id).toBe(inst.id);
      expect(student?.institute_name).toBe(inst.name);

      const feeAccount = store.feeAccounts.find((fa) => fa.admission_id === created.admission.id);
      expect(feeAccount?.institute_id).toBe(inst.id);
      expect(feeAccount?.institute_name).toBe(inst.name);

      const studentFee = store.studentFees.find((sf) => sf.enrollment_id === created.admission.id);
      expect(studentFee?.institute_id).toBe(inst.id);
      expect(studentFee?.institute_name).toBe(inst.name);

      const payment = feeWorkflowService.recordPayment(
        {
          fee_id: studentFee!.id,
          amount_paid: 5000,
          payment_mode: 'UPI',
          payment_date: '2026-12-01',
          transaction_reference: String(Math.floor(10000 + Math.random() * 89999)),
          idempotency_key: `idem-${inst.id}-${Date.now()}`,
        },
        counsellor.id,
        counsellor.role
      );
      expect(payment.institute_id).toBe(inst.id);
      expect(payment.institute_name).toBe(inst.name);

      const verified = feeWorkflowService.verifyPayment(payment.id, accountant.id, 'Verified', {
        reference: payment.transaction_reference!,
        amount: '5000',
        payment_date: '2026-12-01',
        receiving_bank_profile_id: 'bank-acc-01',
      });
      const receipt = store.receipts.find((r) => r.receipt_number === verified.receipt_number);
      expect(receipt?.institute_id).toBe(inst.id);
      expect(receipt?.institute_name).toBe(inst.name);
    }
  });

  it('shows all 6 Vineethaa admissions, enforces counsellor isolation, handles All/unassigned/institute filters, and classifies CRM conversions as active', () => {
    const vineethaaId = '7ead8be8-7101-4a59-bec6-7a01a1c98f09';
    const otherCounsellorId = '33dc6980-d1a6-4e70-8386-932aae1cf672';
    const vineethaa = makeCounsellor(vineethaaId, 'Vineethaa', 'vineethaa.myerp@gmail.com');
    const otherCounsellor = makeCounsellor(otherCounsellorId, 'Other Counsellor', 'other@myerp.local', {
      institute_id: 'inst-nextgen',
      allowed_institutes: ['inst-nextgen'],
    });

    const admNumbers = [
      'ADM-2026-0004',
      'ADM-2026-0005',
      'ADM-2026-0006',
      'ADM-2026-0010',
      'ADM-2026-0012',
      'ADM-2026-0013',
    ];

    const vineethaaLeads: Lead[] = [];
    const seededAdmissions: Admission[] = admNumbers.map((admNum, idx) => {
      const leadId = `lead-vin-${idx}`;
      vineethaaLeads.push({
        id: leadId,
        tenant_id: 'default',
        lead_code: `LD-${idx}`,
        full_name: `Student ${admNum}`,
        phone: `+91 90000 0000${idx}`,
        email: `stu${idx}@example.com`,
        stage: 'Converted',
        notes: `Converted to Admission: ${admNum}`,
        counsellor_id: vineethaaId,
        created_by: vineethaaId,
        institute_id: 'inst-myerp-hub',
        institute_name: 'MyERP Hub',
        created_at: '2026-11-30T11:00:00Z',
        updated_at: '2026-11-30T11:00:00Z',
      });

      return {
        tenant_id: 'default',
        id: `adm-vin-${idx}`,
        admission_number: admNum,
        student_id: `stu-vin-${idx}`,
        student_name: `Student ${admNum}`,
        phone: `+91 90000 0000${idx}`,
        email: `stu${idx}@example.com`,
        dob: '1998-01-01',
        gender: 'Female',
        address: 'Addr',
        city: 'Hyderabad',
        education: 'B.Tech',
        experience_years: 1,
        current_employment_status: 'Student',
        course_id: 'c1000000-0000-4000-a000-000000000101',
        course_name: 'SAP FICO PERSONAL TRAINING',
        training_mode: 'Online',
        admission_date: '2026-11-30',
        course_fee: 35000,
        discount: 0,
        net_payable: 35000,
        payment_plan: 'Full Payment',
        counsellor_id: vineethaaId,
        lead_id: leadId,
        institute_id: idx === 0 ? null : 'inst-myerp-hub',
        institute_name: idx === 0 ? null : 'MyERP Hub',
        status: 'Confirmed',
        created_at: '2026-11-30T11:00:00Z',
        updated_at: '2026-11-30T11:00:00Z',
      };
    });

    // Add another counsellor's admission for NextGen
    seededAdmissions.push({
      ...seededAdmissions[0],
      id: 'adm-other-1',
      admission_number: 'ADM-2026-0003',
      student_id: 'stu-other-1',
      counsellor_id: otherCounsellorId,
      lead_id: 'lead-other-1',
      institute_id: 'inst-nextgen',
      institute_name: 'NextGen',
    });

    store.leads = vineethaaLeads;
    store.admissions = seededAdmissions;

    // 1. Vineethaa sees all 6 of her admissions and NONE of otherCounsellor's
    const vinSnapshot = visibleWorkflowSnapshot(vineethaa);
    const vinAdmissions = vinSnapshot.admissions ?? [];
    expect(vinAdmissions).toHaveLength(6);
    expect(vinAdmissions.every((a) => a.counsellor_id === vineethaaId)).toBe(true);

    // 2. Other counsellor sees only their own 1 admission
    const otherSnapshot = visibleWorkflowSnapshot(otherCounsellor);
    const otherAdmissions = otherSnapshot.admissions ?? [];
    expect(otherAdmissions).toHaveLength(1);
    expect(otherAdmissions[0].id).toBe('adm-other-1');

    // 3. All Institutes filter includes null-institute records; unassigned isolates null; inst-myerp-hub matches MyERP Hub
    const allFiltered = filterAdmissions(vinAdmissions, { search: '', statusFilter: 'All' }).filter((a) =>
      matchesInstituteFilter(a, 'All')
    );
    expect(allFiltered).toHaveLength(6);

    const unassignedFiltered = vinAdmissions.filter((a) => matchesInstituteFilter(a, 'unassigned'));
    expect(unassignedFiltered).toHaveLength(1);

    const myErpFiltered = vinAdmissions.filter((a) => matchesInstituteFilter(a, 'inst-myerp-hub'));
    expect(myErpFiltered).toHaveLength(5);

    const tecopadFiltered = vinAdmissions.filter((a) => matchesInstituteFilter(a, 'inst-tecopad'));
    expect(tecopadFiltered).toHaveLength(0);

    // 4. CRM classifies all 6 converted leads as 'active' (NOT Historical Conversion or Missing Admission)
    for (const lead of vineethaaLeads) {
      const info = classifyLeadConversion(lead, vinAdmissions);
      expect(info.status).toBe('active');
      expect(info.isIntegrityError).toBe(false);
    }
  });
});
