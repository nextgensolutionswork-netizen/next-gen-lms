import { beforeEach, describe, expect, it } from 'vitest';
import { store } from '@/lib/services/data-store';
import {
  clearCourseChangeIdempotencyCache,
  updateStudentAdmissionAndConvert,
} from '@/lib/services/admission-update-service';
import type { Admission, Course, Receipt, Student, StudentFeeAccount, StudentPaymentRecord, UserProfile } from '@/types';

const admin: UserProfile = {
  id: 'usr-cu-admin',
  email: 'cu.admin@example.com',
  full_name: 'CU Admin',
  role: 'admin',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-1',
  allowed_institutes: ['inst-1'],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const sales: UserProfile = {
  id: 'usr-cu-sales',
  email: 'cu.sales@example.com',
  full_name: 'CU Sales',
  role: 'counsellor',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-1',
  allowed_institutes: ['inst-1'],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const consultantA: UserProfile = {
  id: 'usr-cu-cons-a',
  email: 'cons.a@example.com',
  full_name: 'Consultant A',
  role: 'consultant',
  is_active: true,
  tenant_id: 'default',
  institute_id: 'inst-1',
  allowed_institutes: ['inst-1'],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const consultantInactive: UserProfile = {
  ...consultantA,
  id: 'usr-cu-cons-inactive',
  full_name: 'Inactive Consultant',
  is_active: false,
};

const consultantOtherTenant: UserProfile = {
  ...consultantA,
  id: 'usr-cu-cons-tenant2',
  full_name: 'Other Tenant Consultant',
  tenant_id: 'tenant-2',
};

const consultantOtherInst: UserProfile = {
  ...consultantA,
  id: 'usr-cu-cons-inst2',
  full_name: 'Other Inst Consultant',
  institute_id: 'inst-2',
  allowed_institutes: ['inst-2'],
};

const normalCourse: Course = {
  id: 'crs-cu-normal',
  course_name: 'SAP FICO Normal Training',
  course_code: 'FICO-NT',
  description: '',
  duration_weeks: 12,
  category: 'SAP Functional',
  price: 24999,
  status: 'Published',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const personalCourse: Course = {
  id: 'crs-cu-personal',
  course_name: 'SAP FICO Personal Training',
  course_code: 'FICO-PT',
  description: '',
  duration_weeks: 12,
  category: 'SAP Functional',
  price: 34999,
  status: 'Published',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

function seedCase(paidAmount: number, prevDiscount = 2000) {
  const admId = 'adm-cu-1';
  const stuId = 'stu-cu-1';
  const adm: Admission = {
    id: admId,
    admission_number: 'ADM-CU-0001',
    student_id: stuId,
    student_name: 'Riya Sharma',
    phone: '+91 9876543210',
    email: 'riya@example.com',
    course_id: normalCourse.id,
    course_name: normalCourse.course_name,
    training_category: 'Normal Training',
    training_mode: 'Online',
    admission_date: '2026-12-01',
    course_fee: 24999,
    discount: prevDiscount,
    net_payable: 24999 - prevDiscount,
    payment_plan: 'Full Payment',
    counsellor_id: sales.id,
    counsellor_name: sales.full_name,
    status: 'Confirmed',
    tenant_id: 'default',
    institute_id: 'inst-1',
    institute_name: 'MyERP Hub',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  } as Admission;
  const stu: Student = {
    id: stuId,
    user_id: 'u-cu-1',
    admission_id: admId,
    admission_number: adm.admission_number,
    student_code: 'STU-CU-001',
    full_name: adm.student_name,
    email: adm.email,
    phone: adm.phone,
    course_id: normalCourse.id,
    course_name: normalCourse.course_name,
    training_category: 'Normal Training',
    joining_date: '2026-12-01',
    status: 'Active',
    total_fee: adm.net_payable,
    paid_amount: paidAmount,
    outstanding_amount: Math.max(0, adm.net_payable - paidAmount),
    attendance_percentage: 0,
    course_progress: 0,
    placement_status: 'Not Started',
    tenant_id: 'default',
    institute_id: 'inst-1',
    institute_name: 'MyERP Hub',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  } as Student;
  const fa: StudentFeeAccount = {
    id: 'fa-cu-1',
    student_id: stuId,
    admission_id: admId,
    course_id: normalCourse.id,
    payment_plan: 'Full Payment',
    original_fee: 24999,
    discount: prevDiscount,
    net_payable: adm.net_payable,
    paid_amount: paidAmount,
    outstanding_amount: Math.max(0, adm.net_payable - paidAmount),
    status: paidAmount >= adm.net_payable ? 'Paid' : 'Partially Paid',
    tenant_id: 'default',
    institute_id: 'inst-1',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  } as StudentFeeAccount;
  const pays: StudentPaymentRecord[] =
    paidAmount > 0
      ? [
          {
            id: 'sp-cu-1',
            student_id: stuId,
            paid_amount: paidAmount,
            verification_status: 'Verified',
            status: 'Approved',
            tenant_id: 'default',
            payment_date: '2026-12-02',
            payment_mode: 'UPI',
            receipt_number: 'RCP-CU-001',
            created_at: '2026-12-02T00:00:00Z',
            updated_at: '2026-12-02T00:00:00Z',
          } as any,
        ]
      : [];
  const receipts: Receipt[] =
    paidAmount > 0
      ? [
          {
            id: 'rcp-cu-1',
            receipt_number: 'RCP-CU-001',
            payment_id: 'sp-cu-1',
            student_id: stuId,
            student_name: stu.full_name,
            admission_number: adm.admission_number,
            course_name: normalCourse.course_name,
            payment_amount: paidAmount,
            payment_mode: 'UPI',
            payment_date: '2026-12-02',
            remaining_balance: Math.max(0, adm.net_payable - paidAmount),
            authorized_by: 'Accounts',
            institute_name: 'MyERP Hub',
            institute_address: '',
            institute_phone: '',
            institute_gst: '',
            created_at: '2026-12-02T00:00:00Z',
          },
        ]
      : [];

  store.courses = [normalCourse, personalCourse];
  store.users = [admin, sales, consultantA, consultantInactive, consultantOtherTenant, consultantOtherInst];
  store.admissions = [adm];
  store.students = [stu];
  store.feeAccounts = [fa];
  store.studentPayments = pays;
  store.receipts = receipts;
  store.payments = [];
  store.studentFees = [];
  store.auditLogs = [];
  store.notifications = [];
  store.financeSettings = {
    ...(store.financeSettings || {}),
    medium_discount_max_percent: 10,
    exceptional_discount_threshold: 25,
  } as any;
}

describe('Course Upgrade/Downgrade with Automatic Fee & Discount Recalculation', () => {
  beforeEach(() => {
    clearCourseChangeIdempotencyCache();
  });

  it('1. Normal -> Personal with NO prior payment resets old discount to 0 and computes full fee', async () => {
    seedCase(0, 3000);
    const res = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-cu-1',
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
      },
      actor: sales,
    });
    expect(res.feeSummary.previousDiscount).toBe(3000);
    expect(res.feeSummary.newDiscount).toBe(0);
    expect(res.feeSummary.newTrainingFee).toBe(34999);
    expect(res.feeSummary.newNetFee).toBe(34999);
    expect(res.feeSummary.revisedOutstanding).toBe(34999);
    expect(res.feeSummary.balanceStatus).toBe('due');
    expect(store.students[0].course_name).toBe('SAP FICO Personal Training');
    expect(store.feeAccounts[0].net_payable).toBe(34999);
  });

  it('2. Normal -> Personal with FULL prior payment (₹24,999) yields ₹10,000 balance and preserves receipt', async () => {
    seedCase(24999, 0);
    const res = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-cu-1',
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
      },
      actor: sales,
    });
    expect(res.feeSummary.newNetFee).toBe(34999);
    expect(res.feeSummary.verifiedPaidAmount).toBe(24999);
    expect(res.feeSummary.revisedOutstanding).toBe(10000);
    expect(res.feeSummary.overpaymentAmount).toBe(0);
    expect(store.receipts[0].payment_amount).toBe(24999);
    expect(store.receipts[0].course_name).toBe('SAP FICO Normal Training');
    expect((store.studentPayments[0] as any).paid_amount).toBe(24999);
  });

  it('3. Normal -> Personal with PARTIAL payment (₹10,000) yields ₹24,999 balance', async () => {
    seedCase(10000, 0);
    const res = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-cu-1',
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
      },
      actor: sales,
    });
    expect(res.feeSummary.revisedOutstanding).toBe(24999);
  });

  it('4. Normal -> Personal with authorized Sales manual discount and reason applies revised net fee', async () => {
    seedCase(0, 5000);
    const res = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-cu-1',
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        discount: 2000, // 5.71% <= 10%
        discount_reason: 'Upgrade loyalty offer',
        consultant_id: consultantA.id,
        confirm_course_change: true,
      },
      actor: sales,
    });
    expect(res.feeSummary.newDiscount).toBe(2000);
    expect(res.feeSummary.newNetFee).toBe(32999);
  });

  it('5. Rejects discount override exceeding Sales limit (403) and missing reason (400)', async () => {
    seedCase(0, 0);
    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: 'adm-cu-1',
        payload: {
          course_id: personalCourse.id,
          training_category: 'Personal Training',
          discount: 1000,
          consultant_id: consultantA.id,
          confirm_course_change: true,
        },
        actor: sales,
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'DISCOUNT_REASON_REQUIRED' });

    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: 'adm-cu-1',
        payload: {
          course_id: personalCourse.id,
          training_category: 'Personal Training',
          discount: 10000, // 28.57% > 10%
          discount_reason: 'Requested big discount',
          consultant_id: consultantA.id,
          confirm_course_change: true,
        },
        actor: sales,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'DISCOUNT_OVERRIDE_REQUIRES_ADMIN' });
  });

  it('6. Personal -> Normal with overpayment computes credit without auto-refund and blocks Sales', async () => {
    seedCase(34999, 0);
    // Move to Personal first as admin
    await updateStudentAdmissionAndConvert({
      admissionId: 'adm-cu-1',
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
      },
      actor: admin,
    });

    // Sales blocked from downgrade creating overpayment
    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: 'adm-cu-1',
        payload: {
          course_id: normalCourse.id,
          training_category: 'Normal Training',
          confirm_course_change: true,
        },
        actor: sales,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'OVERPAYMENT_REQUIRES_FINANCE_AUTH' });

    // Admin allowed: records overpayment credit of ₹10,000, no auto-refund
    const downgrade = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-cu-1',
      payload: {
        course_id: normalCourse.id,
        training_category: 'Normal Training',
        confirm_course_change: true,
      },
      actor: admin,
    });
    expect(downgrade.feeSummary.newNetFee).toBe(24999);
    expect(downgrade.feeSummary.signedBalance).toBe(-10000);
    expect(downgrade.feeSummary.balanceStatus).toBe('overpayment');
    expect(downgrade.feeSummary.overpaymentAmount).toBe(10000);
    expect(downgrade.feeSummary.revisedOutstanding).toBe(0);
    expect((store.studentPayments[0] as any).paid_amount).toBe(34999);
  });

  it('7. Enforces consultant active/tenant/institute validation and explicit confirmation', async () => {
    seedCase(0, 0);
    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: 'adm-cu-1',
        payload: {
          course_id: personalCourse.id,
          training_category: 'Personal Training',
          consultant_id: consultantA.id,
          confirm_course_change: false,
        },
        actor: sales,
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'CONFIRMATION_REQUIRED' });

    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: 'adm-cu-1',
        payload: {
          course_id: personalCourse.id,
          training_category: 'Personal Training',
          consultant_id: consultantInactive.id,
          confirm_course_change: true,
        },
        actor: sales,
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'CONSULTANT_INACTIVE' });

    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: 'adm-cu-1',
        payload: {
          course_id: personalCourse.id,
          training_category: 'Personal Training',
          consultant_id: consultantOtherTenant.id,
          confirm_course_change: true,
        },
        actor: sales,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'CONSULTANT_TENANT_MISMATCH' });

    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: 'adm-cu-1',
        payload: {
          course_id: personalCourse.id,
          training_category: 'Personal Training',
          consultant_id: consultantOtherInst.id,
          confirm_course_change: true,
        },
        actor: sales,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'CONSULTANT_INSTITUTE_MISMATCH' });
  });

  it('8. Duplicate-request safety via idempotency_key prevents duplicate audits and preserves single admission/student', async () => {
    seedCase(0, 0);
    const payload = {
      course_id: personalCourse.id,
      training_category: 'Personal Training' as const,
      consultant_id: consultantA.id,
      confirm_course_change: true,
      idempotency_key: 'idem-cu-retry-1',
    };
    const r1 = await updateStudentAdmissionAndConvert({ admissionId: 'adm-cu-1', payload, actor: sales });
    const r2 = await updateStudentAdmissionAndConvert({ admissionId: 'adm-cu-1', payload, actor: sales });
    expect(r2.feeSummary.newNetFee).toBe(r1.feeSummary.newNetFee);
    expect(store.auditLogs.filter((l) => l.action === 'ADMISSION_UPDATED_OR_CONVERTED')).toHaveLength(1);
    expect(store.admissions).toHaveLength(1);
    expect(store.students).toHaveLength(1);
  });

  it('9. Prevents Sales from forging course_fee below authoritative standard price', async () => {
    seedCase(0, 0);
    const res = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-cu-1',
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        course_fee: 1, // forged client value
        consultant_id: consultantA.id,
        confirm_course_change: true,
      },
      actor: sales,
    });
    expect(res.feeSummary.newTrainingFee).toBe(34999);
    expect(res.feeSummary.newNetFee).toBe(34999);
  });

  it('10. Excludes reversed, refunded, rejected, and pending payments from verifiedPaidAmount', async () => {
    seedCase(10000, 0);
    store.studentPayments.push(
      {
        id: 'sp-rev',
        student_id: 'stu-cu-1',
        paid_amount: 5000,
        verification_status: 'Verified',
        status: 'Reversed',
        tenant_id: 'default',
      } as any,
      {
        id: 'sp-ref',
        student_id: 'stu-cu-1',
        paid_amount: 4000,
        verification_status: 'Verified',
        status: 'Refunded',
        tenant_id: 'default',
      } as any,
      {
        id: 'sp-rej',
        student_id: 'stu-cu-1',
        paid_amount: 3000,
        verification_status: 'Rejected',
        status: 'Approved',
        tenant_id: 'default',
      } as any,
      {
        id: 'sp-pend',
        student_id: 'stu-cu-1',
        paid_amount: 2000,
        verification_status: 'Pending Verification',
        status: 'Pending',
        tenant_id: 'default',
      } as any
    );

    const res = await updateStudentAdmissionAndConvert({
      admissionId: 'adm-cu-1',
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
      },
      actor: sales,
    });
    expect(res.feeSummary.verifiedPaidAmount).toBe(10000);
    expect(res.feeSummary.revisedOutstanding).toBe(24999);
  });

  it('11. Rejects reusing an idempotency_key with a different payload (409 conflict)', async () => {
    seedCase(0, 0);
    await updateStudentAdmissionAndConvert({
      admissionId: 'adm-cu-1',
      payload: {
        course_id: personalCourse.id,
        training_category: 'Personal Training',
        consultant_id: consultantA.id,
        confirm_course_change: true,
        idempotency_key: 'idem-cu-conflict',
      },
      actor: sales,
    });

    await expect(
      updateStudentAdmissionAndConvert({
        admissionId: 'adm-cu-1',
        payload: {
          course_id: personalCourse.id,
          training_category: 'Personal Training',
          discount: 1500,
          discount_reason: 'Different payload',
          consultant_id: consultantA.id,
          confirm_course_change: true,
          idempotency_key: 'idem-cu-conflict',
        },
        actor: sales,
      })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
