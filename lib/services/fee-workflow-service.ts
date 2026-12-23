import {
  actualPaymentDate,
  normalizePaymentFields,
  validateNextDueDate,
  validatePaymentEntry,
} from './payment-entry-rules';
import { validateManualPaymentVerification, type ManualPaymentVerification } from './manual-payment-verification';
import { getAuthorizedBankAccounts } from '@/lib/utils/bank-autofill';
import { store } from './data-store';
import { assertSameTenant, isAccountsUser, tenantId } from '@/lib/auth/tenant';
import { paymentAudit, paymentNotification } from './payment-events';
import { forwardApprovedPaymentToOnboarding, forwardSubmittedPaymentToOnboarding } from './onboarding-service';
import { receiptAmounts } from './receipt-amounts';
import { isPaymentPending } from '@/lib/utils/dashboard-metrics';
import {
  addCalendarMonthsYmd,
  calculateServerFeeAmount,
  getPaymentCategoryLabel,
  getSapServerTypeLabel,
  isNonCourseAddonPayment,
  normalizePaymentCategory,
  validateServerValidityMonths,
  type PaymentCategoryCode,
  type SapServerTypeCode,
} from '@/lib/utils/payment-categories';
import { getEffectiveSapAllocationStatus } from '@/lib/utils/sap-server-status';
import { applyVerifiedServerFeePayment } from './sap-entitlement-service';
import {
  OFFICIAL_INSTITUTE_ADDRESS,
  OFFICIAL_LOGO_PATH,
  OFFICIAL_RECEIPT_TERMS_TEXT,
  resolveInstituteAddress,
} from '@/lib/constants/branding';
import {
  StudentFee,
  FeeCategoryItem,
  FeeApprovalHistory,
  FeeRevisionRequest,
  StudentPaymentRecord,
  StudentFinancialLedgerEntry,
  StudentRefundRequest,
  FinanceWorkflowSettings,
  FeeApprovalStatus,
  StudentFinancialStatus,
  GlobalFeeCategory,
  FeeReferenceType,
  PaymentMethod,
  StudentFeeAccount,
  Payment,
  Receipt,
  Installment,
} from '@/types';

const receiptSequenceFloorByYear = new Map<number, number>();

export function setReceiptSequenceFloor(year: number, seq: number): void {
  if (!Number.isSafeInteger(seq) || seq <= 0) {
    receiptSequenceFloorByYear.delete(year);
    return;
  }
  const current = receiptSequenceFloorByYear.get(year) || 0;
  if (seq > current) {
    receiptSequenceFloorByYear.set(year, seq);
  }
}

export function clearReceiptSequenceFloor(): void {
  receiptSequenceFloorByYear.clear();
}

export function parseReceiptSequenceNumber(number: string | null | undefined, year: number): number {
  const prefix = `REC-${year}-`;
  if (!number || !/^REC-\d{4}-\d{6,}$/.test(number) || !number.startsWith(prefix)) return 0;
  const seq = Number(number.slice(prefix.length));
  return Number.isSafeInteger(seq) && seq > 0 ? seq : 0;
}

function getReceiptSequenceFloor(year: number): number {
  return receiptSequenceFloorByYear.get(year) || 0;
}

export class FeeWorkflowService {
  /**
   * List all fee categories
   */
  public getFeeCategories(activeOnly = true): FeeCategoryItem[] {
    const list = store.feeCategories || [];
    return activeOnly ? list.filter((c) => c.is_active) : list;
  }

  /**
   * Create or update a configurable fee category
   */
  public createFeeCategory(
    input: Omit<FeeCategoryItem, 'id' | 'created_at'>,
    adminUserId: string
  ): FeeCategoryItem {
    const user = store.users.find((u) => u.id === adminUserId);
    if (user && user.role !== 'admin' && user.role !== 'super_admin' && user.role !== 'accountant') {
      throw new Error('Unauthorized: Only Finance or Admin staff can configure fee categories.');
    }

    const newCategory: FeeCategoryItem = {
      ...input,
      is_taxable: false,
      gst_rate: 0,
      id: `cat-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      created_at: new Date().toISOString(),
    };

    if (!store.feeCategories) store.feeCategories = [];
    store.feeCategories.push(newCategory);
    store.persist();
    return newCategory;
  }

  /**
   * Get student fees with optional filters
   */
  public getStudentFees(filters?: {
    student_id?: string;
    approval_status?: FeeApprovalStatus;
    fee_category?: string;
    reference_type?: FeeReferenceType;
  }): StudentFee[] {
    let fees = [...(store.studentFees || [])];

    if (filters?.student_id) {
      fees = fees.filter((f) => f.student_id === filters.student_id);
    }
    if (filters?.approval_status) {
      fees = fees.filter((f) => f.approval_status === filters.approval_status);
    }
    if (filters?.fee_category) {
      fees = fees.filter((f) => f.fee_category === filters.fee_category);
    }
    if (filters?.reference_type) {
      fees = fees.filter((f) => f.reference_type === filters.reference_type);
    }

    return fees.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  /**
   * Get single student fee by ID
   */
  public getStudentFeeById(feeId: string): StudentFee | undefined {
    return (store.studentFees || []).find((f) => f.id === feeId);
  }

  /**
   * Create a proposed student fee (Counsellor role or Admin)
   */
  public createFeeProposal(
    input: {
      student_id: string;
      fee_category: string;
      reference_type?: FeeReferenceType;
      reference_id?: string;
      course_id?: string;
      batch_id?: string;
      sap_module?: string;
      placement_enrollment_id?: string;
      standard_fee: number;
      proposed_fee?: number;
      discount_amount?: number;
      discount_percentage?: number;
      discount_reason?: string;
      tax_gst_amount?: number;
      additional_charges?: number;
      payment_plan?: 'Full Payment' | '2 Installments' | '3 Installments' | 'Custom';
      number_of_installments?: number;
      first_due_date?: string;
      counsellor_notes?: string;
      auto_submit?: boolean;
    },
    counsellorUserId: string,
    counsellorRole = 'counsellor'
  ): StudentFee {
    const student = store.students.find((s) => s.id === input.student_id);
    if (!student) {
      throw new Error(`Student not found with ID ${input.student_id}`);
    }

    const counsellorUser = store.users.find((u) => u.id === counsellorUserId);
    const counsellorName = counsellorUser?.full_name || 'Counsellor Staff';

    const standard_fee = Number(input.standard_fee) || 0;
    const proposed_fee = input.proposed_fee !== undefined ? Number(input.proposed_fee) : standard_fee;

    let discount_amount = Number(input.discount_amount) || 0;
    let discount_percentage = Number(input.discount_percentage) || 0;

    if (discount_amount > 0 && discount_percentage === 0 && proposed_fee > 0) {
      discount_percentage = Number(((discount_amount / proposed_fee) * 100).toFixed(2));
    } else if (discount_percentage > 0 && discount_amount === 0 && proposed_fee > 0) {
      discount_amount = Number(((proposed_fee * discount_percentage) / 100).toFixed(2));
    }

    const netFee = Math.max(0, proposed_fee - discount_amount);
    const tax_gst_amount = 0;
    const additional_charges = Number(input.additional_charges) || 0;
    const final_payable = netFee + tax_gst_amount + additional_charges;

    // Determine approval level requirement based on discount
    let discount_approval_level: 'Accountant' | 'Finance Manager' | 'Management' = 'Accountant';
    const settings = store.financeSettings;
    if (settings) {
      if (discount_percentage > settings.exceptional_discount_threshold) {
        discount_approval_level = 'Management';
      } else if (discount_percentage > settings.medium_discount_max_percent) {
        discount_approval_level = 'Finance Manager';
      }
    }

    const course = input.course_id
      ? store.courses.find((c) => c.id === input.course_id)
      : store.courses.find((c) => c.id === student.course_id);
    const batch = input.batch_id
      ? store.batches.find((b) => b.id === input.batch_id)
      : store.batches.find((b) => b.id === student.batch_id);

    const feeId = `fee-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const now = new Date().toISOString();

    const isSubmitted = !!input.auto_submit;
    const status: FeeApprovalStatus = isSubmitted ? 'Pending Accountant Approval' : 'Draft';

    const newFee: StudentFee = {
      tenant_id: tenantId(student),
      enrollment_id: student.admission_id,
      id: feeId,
      student_id: student.id,
      student_name: student.full_name,
      student_code: student.student_code || student.id,
      admission_number: student.admission_number,
      fee_category: input.fee_category,
      reference_type: input.reference_type || 'General',
      reference_id: input.reference_id,
      course_id: course?.id,
      course_name: course?.course_name,
      batch_id: batch?.id,
      batch_name: batch?.batch_name,
      sap_module: input.sap_module || student.course_name,
      placement_enrollment_id: input.placement_enrollment_id,

      standard_fee,
      proposed_fee,
      discount_amount,
      discount_percentage,
      discount_reason: input.discount_reason,
      discount_approval_level,
      tax_gst_amount,
      additional_charges,
      final_payable,
      paid_amount: 0,
      outstanding_amount: final_payable,

      payment_plan: input.payment_plan || 'Full Payment',
      number_of_installments:
        input.number_of_installments !== undefined
          ? input.number_of_installments
          : (input.payment_plan === '2 Installments'
          ? 2
          : input.payment_plan === '3 Installments'
          ? 3
          : 1),
      first_due_date: input.first_due_date || now.split('T')[0],

      counsellor_id: counsellorUserId,
      counsellor_name: counsellorName,
      counsellor_notes: input.counsellor_notes,

      approval_status: status,
      submitted_by: isSubmitted ? counsellorUserId : undefined,
      submitted_by_name: isSubmitted ? counsellorName : undefined,
      submitted_at: isSubmitted ? now : undefined,

      version: 1,
      is_payable: false,

      created_at: now,
      updated_at: now,
    };

    if (!store.studentFees) store.studentFees = [];
    store.studentFees.unshift(newFee);

    // Record creation history
    this.recordApprovalHistory({
      fee_id: feeId,
      student_id: student.id,
      action: isSubmitted ? 'Submitted' : 'Created',
      actor_id: counsellorUserId,
      actor_name: counsellorName,
      actor_role: counsellorRole,
      new_status: status,
      amount_snapshot: final_payable,
      discount_snapshot: discount_amount,
      notes: isSubmitted
        ? `Fee proposal auto-submitted for accountant approval: ₹${final_payable}`
        : `Fee proposal drafted by ${counsellorName}`,
    });

    store.persist();
    return newFee;
  }

  /**
   * Submit an existing draft or returned fee for Accountant Approval
   */
  public submitFeeForApproval(
    feeId: string,
    counsellorUserId: string,
    notes?: string
  ): StudentFee {
    const fee = this.getStudentFeeById(feeId);
    if (!fee) throw new Error(`Fee with ID ${feeId} not found.`);

    if (fee.approval_status === 'Approved') {
      throw new Error('This fee is already approved and cannot be re-submitted directly. Use Fee Revision.');
    }

    const user = store.users.find((u) => u.id === counsellorUserId);
    const userName = user?.full_name || 'Counsellor';
    const oldStatus = fee.approval_status;
    const now = new Date().toISOString();

    fee.approval_status = 'Pending Accountant Approval';
    fee.submitted_by = counsellorUserId;
    fee.submitted_by_name = userName;
    fee.submitted_at = now;
    if (notes) fee.counsellor_notes = notes;
    fee.updated_at = now;

    this.recordApprovalHistory({
      fee_id: fee.id,
      student_id: fee.student_id,
      action: 'Submitted',
      actor_id: counsellorUserId,
      actor_name: userName,
      actor_role: user?.role || 'counsellor',
      old_status: oldStatus,
      new_status: 'Pending Accountant Approval',
      amount_snapshot: fee.final_payable,
      discount_snapshot: fee.discount_amount,
      notes: notes || 'Submitted for Accountant review and approval',
    });

    store.persist();
    return fee;
  }

  /**
   * Accountant Approves Fee Proposal
   * STRICT SEPARATION OF DUTIES ENFORCED:
   * The user who created or submitted the fee proposal CANNOT approve it!
   */
  public approveFee(
    feeId: string,
    accountantUserId: string,
    notes?: string
  ): StudentFee {
    const fee = this.getStudentFeeById(feeId);
    if (!fee) throw new Error(`Fee with ID ${feeId} not found.`);

    // Strict Separation of Duties check
    if (fee.counsellor_id === accountantUserId || fee.submitted_by === accountantUserId) {
      throw new Error(
        'Separation of duties violation: The creator or submitter of a fee proposal cannot approve their own fee.'
      );
    }

    const accountantUser = store.users.find((u) => u.id === accountantUserId);
    if (
      !accountantUser ||
      accountantUser.is_active === false ||
      (accountantUser.role !== 'accountant' &&
        accountantUser.role !== 'super_admin' &&
        accountantUser.role !== 'admin')
    ) {
      throw new Error('Unauthorized: Only an Accountant or Finance Director can approve fees.');
    }

    const accountantName = accountantUser?.full_name || 'Accountant Staff';
    const oldStatus = fee.approval_status;
    const now = new Date().toISOString();

    // Approval establishes a fee balance
    fee.tax_gst_amount = 0;
    if (!fee.payment_plan) fee.payment_plan = 'Full Payment';
    if (fee.number_of_installments === undefined || fee.number_of_installments === null || fee.number_of_installments === 0) {
      fee.number_of_installments =
        fee.payment_plan === '2 Installments'
          ? 2
          : fee.payment_plan === '3 Installments'
          ? 3
          : 1;
    }
    fee.final_payable = Number((Math.max(0, fee.proposed_fee - fee.discount_amount) + (fee.additional_charges || 0)).toFixed(2));
    fee.outstanding_amount = Math.max(0, Number((fee.final_payable - fee.paid_amount).toFixed(2)));
    fee.approval_status = 'Approved';
    fee.approved_by = accountantUserId;
    fee.approved_by_name = accountantName;
    fee.approved_at = now;
    fee.approved_fee = fee.proposed_fee;
    fee.approved_discount = fee.discount_amount;
    fee.approved_tax = fee.tax_gst_amount;
    fee.approved_total = fee.final_payable;
    fee.invoice_number ??= `INV-${fee.id}`;
    fee.invoice_date ??= now.split('T')[0];
    fee.invoice_approved_amount ??= fee.final_payable;
    fee.approval_notes = notes || 'Approved by Finance';
    fee.is_payable = true;
    fee.updated_at = now;

    // Create approval history
    this.recordApprovalHistory({
      fee_id: fee.id,
      student_id: fee.student_id,
      action: 'Approved',
      actor_id: accountantUserId,
      actor_name: accountantName,
      actor_role: accountantUser?.role || 'accountant',
      old_status: oldStatus,
      new_status: 'Approved',
      amount_snapshot: fee.final_payable,
      discount_snapshot: fee.discount_amount,
      notes: notes || 'Fee proposal officially approved and marked payable.',
    });

    // Create initial Student Financial Ledger entry (Fee Raised)
    this.recordLedgerEntry({
      student_id: fee.student_id,
      entry_date: now.split('T')[0],
      entry_type: 'Fee Raised',
      fee_category: fee.fee_category,
      reference_type: fee.reference_type,
      reference_id: fee.id,
      debit: fee.final_payable,
      credit: 0,
      description: `Approved ${fee.fee_category} (Gross: ₹${fee.proposed_fee.toLocaleString('en-IN')}, Discount: ₹${fee.discount_amount.toLocaleString('en-IN')})`,
      recorded_by: accountantUserId,
    });

    // Dual-Ledger Sync: Ensure legacy StudentFeeAccount exists and is strictly updated/backported
    if (!store.feeAccounts) store.feeAccounts = [];
    let feeAccount = store.feeAccounts.find(
      (fa) =>
        fa.id === `fa-${fee.id}` ||
        fa.id === fee.id.replace('fee-', '') ||
        (fee.course_id && fa.course_id === fee.course_id && fa.student_id === fee.student_id)
    );

    if (feeAccount) {
      feeAccount.original_fee = fee.proposed_fee;
      feeAccount.discount = fee.discount_amount;
      feeAccount.discount_reason = fee.discount_reason || feeAccount.discount_reason;
      feeAccount.net_payable = fee.final_payable;
      feeAccount.outstanding_amount = Math.max(0, fee.final_payable - feeAccount.paid_amount);
      feeAccount.payment_plan = fee.payment_plan || feeAccount.payment_plan;
      feeAccount.status = feeAccount.outstanding_amount === 0 ? 'Paid' : (feeAccount.paid_amount > 0 ? 'Partially Paid' : 'Unpaid');
      feeAccount.updated_at = now;

    } else {
      feeAccount = {
        tenant_id: tenantId(fee),
        id: `fa-${fee.id}`,
        student_id: fee.student_id,
        student_name: fee.student_name,
        admission_id: fee.enrollment_id || fee.admission_number,
        course_id: fee.course_id || 'crs-general',
        course_name: fee.course_name || fee.fee_category,
        original_fee: fee.proposed_fee,
        discount: fee.discount_amount,
        discount_reason: fee.discount_reason,
        net_payable: fee.final_payable,
        paid_amount: fee.paid_amount,
        outstanding_amount: fee.outstanding_amount,
        payment_plan: fee.payment_plan,
        status: fee.outstanding_amount === 0 ? 'Paid' : (fee.paid_amount > 0 ? 'Partially Paid' : 'Unpaid'),
        created_at: fee.created_at,
        updated_at: now,
      };
      store.feeAccounts.push(feeAccount);

    }

    fee.fee_account_id = feeAccount.id;

    // Generate or synchronize installment records in store.installments
    this.generateInstallmentsForFee(fee, feeAccount.id);

    // Sync student record
    const student = store.students.find((s) => s.id === fee.student_id);
    if (student) {
      student.total_fee = fee.final_payable;
      student.discount = fee.discount_amount;
      student.outstanding_amount = Math.max(0, fee.final_payable - (student.paid_amount || 0));
      student.updated_at = now;
    }

    store.reconcileDualLedgers();
    store.persist();
    return fee;
  }

  /**
   * Generates or synchronizes installment records in store.installments for an approved fee
   */
  public generateInstallmentsForFee(fee: StudentFee, feeAccountId: string): Installment[] {
    if (!store.installments) store.installments = [];

    // Determine number of installments
    let count = fee.number_of_installments || 1;
    if (fee.payment_plan === 'Full Payment') {
      count = 1;
    } else if (fee.payment_plan === '2 Installments') {
      count = 2;
    } else if (fee.payment_plan === '3 Installments') {
      count = 3;
    } else if (fee.payment_plan === 'Custom' && count < 1) {
      count = 2;
    }

    const totalAmount = fee.final_payable;
    const baseDueDate = fee.first_due_date ? new Date(fee.first_due_date) : new Date();

    // Calculate per-installment amounts
    const baseAmount = Math.floor(totalAmount / count);
    const remainder = totalAmount - baseAmount * count;

    const generated: Installment[] = [];
    let remainingPaid = fee.paid_amount || 0;

    for (let i = 1; i <= count; i++) {
      const instAmount = i === count ? baseAmount + remainder : baseAmount;
      const dueDateObj = new Date(baseDueDate);
      dueDateObj.setDate(dueDateObj.getDate() + (i - 1) * 30);
      const dueDateStr = dueDateObj.toISOString().split('T')[0];

      const paidForThis = Math.min(remainingPaid, instAmount);
      remainingPaid = Math.max(0, remainingPaid - paidForThis);

      let status: 'Upcoming' | 'Due' | 'Paid' | 'Partial' | 'Overdue';
      if (paidForThis >= instAmount && instAmount > 0) {
        status = 'Paid';
      } else if (paidForThis > 0) {
        status = 'Partial';
      } else {
        const todayStr = new Date().toISOString().split('T')[0];
        if (dueDateStr < todayStr) {
          status = 'Overdue';
        } else if (i === 1 || dueDateStr <= new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0]) {
          status = 'Due';
        } else {
          status = 'Upcoming';
        }
      }

      const instRecord: Installment = {
        tenant_id: tenantId(fee),
        id: `inst-${fee.id}-${i}`,
        fee_account_id: feeAccountId,
        student_id: fee.student_id,
        installment_number: i,
        amount: instAmount,
        due_date: dueDateStr,
        paid_amount: paidForThis,
        paid_date: paidForThis >= instAmount ? (fee.updated_at?.split('T')[0] || new Date().toISOString().split('T')[0]) : undefined,
        status,
      };

      generated.push(instRecord);
    }

    // Filter out old installments for this fee account and add the new ones
    store.installments = store.installments.filter(
      (inst) => inst.fee_account_id !== feeAccountId && !(inst.student_id === fee.student_id && inst.id.startsWith(`inst-${fee.id}-`))
    );
    store.installments.push(...generated);

    return generated;
  }

  /**
   * Alias for approveFee to support approveFeeProposal naming convention
   */
  public approveFeeProposal(
    feeId: string,
    accountantUserId: string,
    notes?: string
  ): StudentFee {
    return this.approveFee(feeId, accountantUserId, notes);
  }

  /**
   * Accountant Rejects Fee Proposal (requires mandatory reason)
   */
  public rejectFee(
    feeId: string,
    accountantUserId: string,
    reason: string
  ): StudentFee {
    if (!reason || !reason.trim()) {
      throw new Error('A rejection reason is mandatory.');
    }

    const fee = this.getStudentFeeById(feeId);
    if (!fee) throw new Error(`Fee with ID ${feeId} not found.`);

    if (fee.counsellor_id === accountantUserId || fee.submitted_by === accountantUserId) {
      throw new Error('Separation of duties violation: Fee creator cannot reject or approve their own proposal.');
    }

    const accountantUser = store.users.find((u) => u.id === accountantUserId);
    const accountantName = accountantUser?.full_name || 'Accountant Staff';
    const oldStatus = fee.approval_status;
    const now = new Date().toISOString();

    fee.approval_status = 'Rejected';
    fee.rejection_reason = reason;
    fee.is_payable = false;
    fee.updated_at = now;

    this.recordApprovalHistory({
      fee_id: fee.id,
      student_id: fee.student_id,
      action: 'Rejected',
      actor_id: accountantUserId,
      actor_name: accountantName,
      actor_role: accountantUser?.role || 'accountant',
      old_status: oldStatus,
      new_status: 'Rejected',
      amount_snapshot: fee.final_payable,
      discount_snapshot: fee.discount_amount,
      reason: reason,
      notes: `Rejected by ${accountantName}: ${reason}`,
    });

    store.persist();
    return fee;
  }

  /**
   * Accountant Requests Correction from Counsellor
   */
  public requestFeeCorrection(
    feeId: string,
    accountantUserId: string,
    reason: string,
    notes?: string
  ): StudentFee {
    if (!reason || !reason.trim()) {
      throw new Error('A correction reason is mandatory.');
    }

    const fee = this.getStudentFeeById(feeId);
    if (!fee) throw new Error(`Fee with ID ${feeId} not found.`);

    if (fee.counsellor_id === accountantUserId || fee.submitted_by === accountantUserId) {
      throw new Error('Separation of duties violation: Fee creator cannot request correction from themselves.');
    }

    const accountantUser = store.users.find((u) => u.id === accountantUserId);
    const accountantName = accountantUser?.full_name || 'Accountant Staff';
    const oldStatus = fee.approval_status;
    const now = new Date().toISOString();

    fee.approval_status = 'Correction Required';
    fee.correction_reason = reason;
    fee.correction_notes = notes;
    fee.is_payable = false;
    fee.updated_at = now;

    this.recordApprovalHistory({
      fee_id: fee.id,
      student_id: fee.student_id,
      action: 'Correction Requested',
      actor_id: accountantUserId,
      actor_name: accountantName,
      actor_role: accountantUser?.role || 'accountant',
      old_status: oldStatus,
      new_status: 'Correction Required',
      amount_snapshot: fee.final_payable,
      discount_snapshot: fee.discount_amount,
      reason: reason,
      notes: notes,
    });

    store.persist();
    return fee;
  }

  /**
   * Counsellor updates and resubmits a returned fee proposal
   */
  public updateAndResubmitFee(
    feeId: string,
    counsellorUserId: string,
    updates: {
      proposed_fee?: number;
      discount_amount?: number;
      discount_percentage?: number;
      discount_reason?: string;
      tax_gst_amount?: number;
      additional_charges?: number;
      counsellor_notes?: string;
      payment_plan?: 'Full Payment' | '2 Installments' | '3 Installments' | 'Custom';
      number_of_installments?: number;
      first_due_date?: string;
      fee_category?: string;
    }
  ): StudentFee {
    const fee = this.getStudentFeeById(feeId);
    if (!fee) throw new Error(`Fee with ID ${feeId} not found.`);

    if (fee.approval_status === 'Approved') {
      throw new Error('Cannot directly edit an approved fee. Please raise a Fee Revision Request.');
    }

    const proposed_fee = updates.proposed_fee !== undefined ? Number(updates.proposed_fee) : fee.proposed_fee;
    let discount_amount = updates.discount_amount !== undefined ? Number(updates.discount_amount) : fee.discount_amount;
    let discount_percentage = updates.discount_percentage !== undefined ? Number(updates.discount_percentage) : fee.discount_percentage;

    if (updates.discount_amount !== undefined && updates.discount_percentage === undefined && proposed_fee > 0) {
      discount_percentage = Number(((discount_amount / proposed_fee) * 100).toFixed(2));
    } else if (updates.discount_percentage !== undefined && updates.discount_amount === undefined && proposed_fee > 0) {
      discount_amount = Number(((proposed_fee * discount_percentage) / 100).toFixed(2));
    }

    const netFee = Math.max(0, proposed_fee - discount_amount);
    const tax_gst_amount = 0;
    const additional_charges =
      updates.additional_charges !== undefined
        ? Number(updates.additional_charges)
        : fee.additional_charges;
    const final_payable = netFee + tax_gst_amount + additional_charges;

    const counsellorUser = store.users.find((u) => u.id === counsellorUserId);
    const counsellorName = counsellorUser?.full_name || fee.counsellor_name;
    const now = new Date().toISOString();

    fee.proposed_fee = proposed_fee;
    fee.discount_amount = discount_amount;
    fee.discount_percentage = discount_percentage;
    if (updates.discount_reason !== undefined) fee.discount_reason = updates.discount_reason;
    fee.tax_gst_amount = tax_gst_amount;
    fee.additional_charges = additional_charges;
    fee.final_payable = final_payable;
    fee.outstanding_amount = final_payable - fee.paid_amount;
    if (updates.payment_plan) fee.payment_plan = updates.payment_plan;
    if (updates.number_of_installments !== undefined) {
      fee.number_of_installments = updates.number_of_installments;
    } else if (updates.payment_plan) {
      fee.number_of_installments =
        updates.payment_plan === '2 Installments'
          ? 2
          : updates.payment_plan === '3 Installments'
          ? 3
          : 1;
    }
    if (updates.first_due_date) fee.first_due_date = updates.first_due_date;
    if (updates.fee_category) fee.fee_category = updates.fee_category;
    if (updates.counsellor_notes) fee.counsellor_notes = updates.counsellor_notes;

    fee.approval_status = 'Pending Accountant Approval';
    fee.submitted_by = counsellorUserId;
    fee.submitted_by_name = counsellorName;
    fee.submitted_at = now;
    fee.updated_at = now;

    this.recordApprovalHistory({
      fee_id: fee.id,
      student_id: fee.student_id,
      action: 'Submitted',
      actor_id: counsellorUserId,
      actor_name: counsellorName,
      actor_role: counsellorUser?.role || 'counsellor',
      old_status: 'Correction Required',
      new_status: 'Pending Accountant Approval',
      amount_snapshot: final_payable,
      discount_snapshot: discount_amount,
      notes: `Resubmitted after corrections by ${counsellorName}`,
    });

    store.persist();
    return fee;
  }

  /**
   * Request a revision on an already Approved Fee
   */
  public createFeeRevisionRequest(
    feeId: string,
    requestedByUserId: string,
    revisionType: FeeRevisionRequest['revision_type'],
    justification: string,
    proposedChanges: Partial<StudentFee>
  ): FeeRevisionRequest {
    const fee = this.getStudentFeeById(feeId);
    if (!fee) throw new Error(`Fee with ID ${feeId} not found.`);

    if (fee.approval_status !== 'Approved') {
      throw new Error('Revisions can only be requested on already approved fees.');
    }

    const user = store.users.find((u) => u.id === requestedByUserId);
    const userName = user?.full_name || 'Staff User';

    const revision: FeeRevisionRequest = {
      id: `rev-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      original_fee_id: fee.id,
      student_id: fee.student_id,
      student_name: fee.student_name,
      revision_type: revisionType,
      requested_by: requestedByUserId,
      requested_by_name: userName,
      requested_at: new Date().toISOString(),
      justification,
      proposed_changes: proposedChanges,
      status: 'Pending Review',
      created_at: new Date().toISOString(),
    };

    if (!store.feeRevisionRequests) store.feeRevisionRequests = [];
    store.feeRevisionRequests.unshift(revision);
    store.persist();
    return revision;
  }

  /**
   * Accountant Approves a Fee Revision
   */
  public approveFeeRevision(
    revisionId: string,
    accountantUserId: string,
    reviewNotes?: string
  ): { originalFee: StudentFee; newFee: StudentFee; revision: FeeRevisionRequest } {
    const revision = (store.feeRevisionRequests || []).find((r) => r.id === revisionId);
    if (!revision) throw new Error(`Revision request ${revisionId} not found.`);

    if (revision.requested_by === accountantUserId) {
      throw new Error('Separation of duties violation: Submitter cannot approve their own revision request.');
    }

    const originalFee = this.getStudentFeeById(revision.original_fee_id);
    if (!originalFee) throw new Error(`Original fee ${revision.original_fee_id} not found.`);

    const accountantUser = store.users.find((u) => u.id === accountantUserId);
    if (
      !accountantUser ||
      accountantUser.is_active === false ||
      (accountantUser.role !== 'accountant' &&
        accountantUser.role !== 'super_admin' &&
        accountantUser.role !== 'admin')
    ) {
      throw new Error('Unauthorized: Only an Accountant or Finance Director can approve fee revisions.');
    }
    const accountantName = accountantUser?.full_name || 'Accountant';
    const now = new Date().toISOString();

    // Mark original fee as Superseded
    originalFee.approval_status = 'Superseded';
    originalFee.is_payable = false;
    originalFee.updated_at = now;

    // Create new version fee
    const newVersionFee: StudentFee = {
      ...originalFee,
      ...revision.proposed_changes,
      invoice_number: originalFee.invoice_number,
      invoice_date: originalFee.invoice_date,
      invoice_approved_amount: originalFee.invoice_approved_amount,
      id: `fee-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      version: originalFee.version + 1,
      parent_fee_id: originalFee.id,
      approval_status: 'Approved',
      approved_by: accountantUserId,
      approved_by_name: accountantName,
      approved_at: now,
      is_payable: true,
      created_at: now,
      updated_at: now,
    };

    newVersionFee.tax_gst_amount = 0;
    newVersionFee.approved_tax = 0;
    newVersionFee.payment_plan = 'Full Payment';
    newVersionFee.number_of_installments = 0;
    newVersionFee.final_payable = Number((Math.max(0, newVersionFee.proposed_fee - newVersionFee.discount_amount) + (newVersionFee.additional_charges || 0)).toFixed(2));
    newVersionFee.outstanding_amount = Math.max(0, Number((newVersionFee.final_payable - newVersionFee.paid_amount).toFixed(2)));
    newVersionFee.approved_total = newVersionFee.final_payable;

    if (!store.studentFees) store.studentFees = [];
    store.studentFees.unshift(newVersionFee);

    revision.status = 'Approved';
    revision.reviewed_by = accountantUserId;
    revision.reviewed_by_name = accountantName;
    revision.reviewed_at = now;
    revision.review_notes = reviewNotes;

    // Ledger adjustment entry
    const delta = newVersionFee.final_payable - originalFee.final_payable;
    if (delta !== 0) {
      this.recordLedgerEntry({
        student_id: originalFee.student_id,
        entry_date: now.split('T')[0],
        entry_type: 'Fee Adjustment',
        fee_category: originalFee.fee_category,
        reference_type: originalFee.reference_type,
        reference_id: newVersionFee.id,
        debit: delta > 0 ? delta : 0,
        credit: delta < 0 ? Math.abs(delta) : 0,
        description: `Fee Revision ${revision.revision_type}: adjusted by ₹${Math.abs(delta).toLocaleString('en-IN')}`,
        recorded_by: accountantUserId,
      });
    }

    // Backport revision changes to legacy feeAccount and student
    if (!store.feeAccounts) store.feeAccounts = [];
    const revFeeAccount = store.feeAccounts.find(
      (fa) =>
        fa.id === `fa-${originalFee.id}` ||
        fa.id === originalFee.id.replace('fee-', '') ||
        (originalFee.course_id && fa.course_id === originalFee.course_id && fa.student_id === originalFee.student_id) ||
        fa.student_id === originalFee.student_id
    );
    if (revFeeAccount) {
      revFeeAccount.original_fee = newVersionFee.proposed_fee;
      revFeeAccount.discount = newVersionFee.discount_amount;
      revFeeAccount.discount_reason = newVersionFee.discount_reason || revFeeAccount.discount_reason;
      revFeeAccount.net_payable = newVersionFee.final_payable;
      revFeeAccount.paid_amount = newVersionFee.paid_amount;
      revFeeAccount.outstanding_amount = Math.max(0, newVersionFee.final_payable - revFeeAccount.paid_amount);
      revFeeAccount.updated_at = now;
      revFeeAccount.status = revFeeAccount.outstanding_amount === 0 ? 'Paid' : (revFeeAccount.paid_amount > 0 ? 'Partially Paid' : 'Unpaid');
    }

    const revStudent = store.students.find((s) => s.id === originalFee.student_id);
    if (revStudent) {
      revStudent.total_fee = newVersionFee.final_payable;
      revStudent.discount = newVersionFee.discount_amount;
      revStudent.outstanding_amount = Math.max(0, newVersionFee.final_payable - (revStudent.paid_amount || 0));
      revStudent.updated_at = now;
    }

    store.reconcileDualLedgers();
    store.persist();
    return { originalFee, newFee: newVersionFee, revision };
  }

  /**
   * Record Fee Payment
   * Strict Rule: Non-approved fees CANNOT receive payments!
   * All manual entries remain pending until a different Accounts user approves.
   */
  public recordPayment(
    input: {
      student_id?: string;
      enrollment_id?: string;
      idempotency_key?: string;
      fee_id: string;
      amount_paid: number;
      charges?: number;
      payment_mode: PaymentMethod;
      payment_date?: string;
      next_due_date?: string | null;
      transaction_reference?: string | null;
      bank_upi_reference?: string;
      payment_proof_url?: string;
      notes?: string;
      installment_id?: string;
      our_bank_profile_id?: string;
      our_bank_name?: string;
      our_bank_account_name?: string;
      our_bank_account_id?: string;
      our_upi_details?: string;
      payment_category?: PaymentCategoryCode;
      fee_category?: string;
      server_type?: SapServerTypeCode;
      server_validity_months?: number;
      server_start_date?: string;
      server_expiry_date?: string;
    },
    recorderUserId: string,
    recorderRole = 'counsellor'
  ): StudentPaymentRecord {
    input = normalizePaymentFields(input);
    const fee = this.getStudentFeeById(input.fee_id);
    if (!fee) throw new Error(`Fee with ID ${input.fee_id} not found.`);
    const recorder = store.users.find((u) => u.id === recorderUserId);
    if (!recorder || recorder.is_active === false || !['counsellor', 'accountant', 'admin', 'super_admin'].includes(recorder.role)) {
      throw new Error('Unauthorized: This user cannot record payments.');
    }
    assertSameTenant(recorder, fee);
    recorderRole = recorder.role;
    const student = store.students.find((s) => s.id === fee.student_id);
    if (!student) throw new Error('Student not found.');
    assertSameTenant(recorder, student);
    const validEnrollmentIds = [
      fee.enrollment_id,
      student.admission_id,
      student.admission_number,
      fee.admission_number,
    ].filter(Boolean);
    const enrollmentId = fee.enrollment_id || student.admission_id || student.admission_number || student.id;
    if (input.student_id && input.student_id !== fee.student_id) throw new Error('Student does not match fee account.');
    if (input.enrollment_id && validEnrollmentIds.length > 0 && !validEnrollmentIds.includes(input.enrollment_id)) {
      throw new Error('Enrollment does not match fee account.');
    }
    if (input.idempotency_key) {
      const previous = store.studentPayments.find((p) => tenantId(p) === tenantId(recorder) && p.recorded_by === recorder.id && p.idempotency_key === input.idempotency_key);
      if (previous) {
        if (previous.fee_id !== fee.id || previous.amount_paid !== Number(input.amount_paid) || previous.payment_mode !== input.payment_mode || previous.transaction_reference !== input.transaction_reference || previous.payment_proof_url !== input.payment_proof_url || (input.payment_date && previous.payment_date !== input.payment_date)) throw new Error('Conflict: Idempotency key already used for another payment.');
        return previous;
      }
    }

    if (!fee.is_payable || fee.approval_status !== 'Approved') {
      throw new Error(
        `Cannot record payment: This fee is in status "${fee.approval_status}" and is not approved by Finance.`
      );
    }

    const amountPaid = Number(input.amount_paid);
    if (!Number.isFinite(amountPaid) || amountPaid <= 0 || Math.abs(amountPaid * 100 - Math.round(amountPaid * 100)) > 0.000001) {
      throw new Error('Payment amount must be greater than zero.');
    }
    const paymentCategory = normalizePaymentCategory(input.payment_category || input.fee_category);
    const isAddonCategory = paymentCategory === 'SERVER_FEE' || paymentCategory === 'REJOINING_FEE';
    const effectiveFeeCategory = isAddonCategory
      ? getPaymentCategoryLabel(paymentCategory)
      : fee.fee_category;

    let validatedServerType: SapServerTypeCode | undefined;
    let validatedServerMonths: number | undefined;
    let validatedServerStartDate: string | undefined;
    let computedServerExpiryDate: string | undefined;

    if (paymentCategory === 'SERVER_FEE') {
      if (input.server_type !== 'SAP_ECC' && input.server_type !== 'SAP_S4HANA') {
        throw new Error('Server Type (SAP ECC or SAP S/4HANA) is required for Server Fee payments.');
      }
      if (!input.server_validity_months) {
        throw new Error('Server validity duration is required for Server Fee payments.');
      }
      if (!input.server_start_date || !/^\d{4}-\d{2}-\d{2}$/.test(input.server_start_date)) {
        throw new Error('Valid Server Start Date (YYYY-MM-DD) is required for Server Fee payments.');
      }
      validatedServerType = input.server_type;
      validatedServerMonths = validateServerValidityMonths(validatedServerType, input.server_validity_months);
      validatedServerStartDate = input.server_start_date;
      const expectedServerAmount = calculateServerFeeAmount(validatedServerType, validatedServerMonths);
      if (Math.abs(amountPaid - expectedServerAmount) > 0.01) {
        throw new Error(
          `Invalid Server Fee amount: ${getSapServerTypeLabel(validatedServerType)} for ${validatedServerMonths} month${validatedServerMonths > 1 ? 's' : ''} must be ₹${expectedServerAmount.toLocaleString('en-IN')}.`
        );
      }
      computedServerExpiryDate = addCalendarMonthsYmd(validatedServerStartDate, validatedServerMonths);
    }

    const paymentDate = input.payment_date || actualPaymentDate();
    this.validatePaymentDetails(
      fee,
      amountPaid,
      input.transaction_reference || input.bank_upi_reference,
      undefined,
      isAddonCategory,
      paymentDate
    );
    validatePaymentEntry(input);

    const recorderUser = store.users.find((u) => u.id === recorderUserId);
    const recorderName = recorderUser?.full_name || 'Staff User';
    const now = new Date().toISOString();
    const pendingCourseAmount = isAddonCategory
      ? 0
      : this.getPendingCoursePaymentAmount(fee.id, tenantId(recorder));
    const approvedRemaining = Number((fee.final_payable - fee.paid_amount).toFixed(2));
    const availableAfterPending = Number((approvedRemaining - pendingCourseAmount).toFixed(2));
    if (!isAddonCategory && amountPaid > availableAfterPending) {
      throw new Error(
        `Payment exceeds the remaining balance after pending approvals. (Payment: ₹${amountPaid.toLocaleString('en-IN')}, Fee Total: ₹${Number(fee.final_payable || 0).toLocaleString('en-IN')}, Already Paid: ₹${Number(fee.paid_amount || 0).toLocaleString('en-IN')}, Pending Approval: ₹${pendingCourseAmount.toLocaleString('en-IN')}, Available to Record: ₹${Math.max(0, availableAfterPending).toLocaleString('en-IN')})`
      );
    }
    const remainingAfterPayment = Math.max(
      0,
      Number((fee.outstanding_amount - pendingCourseAmount - amountPaid).toFixed(2))
    );
    const validatedNextDueDate =
      !isAddonCategory && 'next_due_date' in input
        ? validateNextDueDate({
            nextDueDate: input.next_due_date,
            paymentDate,
            remainingOutstanding: remainingAfterPayment,
          })
        : undefined;

    // Manual entries are cleared only by a separate Accounts decision.

    const paymentId = `spr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;

    const rawInstallment = input.installment_id
      ? store.installments?.find((i) => i.id === input.installment_id)
      : undefined;

    if (rawInstallment) {
      const isOwner =
        (rawInstallment.fee_account_id === fee.id ||
          rawInstallment.fee_account_id === fee.fee_account_id ||
          (rawInstallment as any).student_fee_id === fee.id ||
          (rawInstallment as any).student_id === fee.student_id) &&
        tenantId(rawInstallment) === tenantId(recorder);

      if (!isOwner) {
        throw new Error('Installment does not belong to this student fee account or tenant.');
      }
    }

    const matchedInstallment = rawInstallment;

    const matchedAdmission = (store.admissions || []).find(
      (a) =>
        a.id === student.admission_id ||
        (fee.enrollment_id && a.id === fee.enrollment_id) ||
        (student.admission_number && a.admission_number === student.admission_number)
    );

    const paymentRecord: StudentPaymentRecord = {
      tenant_id: tenantId(recorder),
      institute_id: fee.institute_id ?? student.institute_id ?? matchedAdmission?.institute_id ?? null,
      institute_name: fee.institute_name ?? student.institute_name ?? matchedAdmission?.institute_name ?? null,
      status: 'Pending Approval',
      enrollment_id: enrollmentId,
      idempotency_key: input.idempotency_key,
      id: paymentId,
      fee_id: fee.id,
      installment_id: matchedInstallment?.id,
      student_id: fee.student_id,
      student_name: fee.student_name,
      admission_number: fee.admission_number,
      student_unique_id: student.student_unique_id || matchedAdmission?.student_unique_id,
      student_code: student.student_code,
      student_phone: student.phone || matchedAdmission?.phone,
      counsellor_id: matchedAdmission?.counsellor_id || fee.counsellor_id,
      counsellor_name: matchedAdmission?.counsellor_name || fee.counsellor_name,
      payment_category: paymentCategory,
      fee_category: effectiveFeeCategory,
      ...(validatedServerType ? {
        server_type: validatedServerType,
        server_validity_months: validatedServerMonths,
        server_start_date: validatedServerStartDate,
        server_expiry_date: computedServerExpiryDate,
      } : {}),
      amount_paid: amountPaid,
      payment_date: paymentDate,
      ...(validatedNextDueDate !== undefined ? { next_due_date: validatedNextDueDate } : {}),
      payment_mode: input.payment_mode,
      transaction_reference: input.transaction_reference,
      bank_upi_reference: input.bank_upi_reference,
      payment_proof_url: input.payment_proof_url,
      notes: (() => {
        const chargesVal = Number(input.charges || 0);
        const baseNotes = input.notes?.trim() || '';
        if (chargesVal > 0 && !baseNotes.includes('Transaction Charges:')) {
          return [baseNotes, `Transaction Charges: ₹${chargesVal.toLocaleString('en-IN')}`].filter(Boolean).join(' | ');
        }
        return input.notes;
      })(),
      ...(Number(input.charges || 0) > 0 ? { charges: Number(input.charges) } : {}),
      our_bank_profile_id: input.our_bank_profile_id,
      our_bank_name: input.our_bank_name,
      our_bank_account_name: input.our_bank_account_name,
      our_bank_account_id: input.our_bank_account_id,
      our_upi_details: input.our_upi_details,
      recorded_by: recorderUserId,
      recorded_by_name: recorderName,
      recorded_by_role: recorderRole,
      verification_status: 'Pending Verification',
      created_at: now,
    };

    if (!store.studentPayments) store.studentPayments = [];
    store.studentPayments.unshift(paymentRecord);
    paymentAudit('PAYMENT_SUBMITTED', paymentRecord, recorder);
    store.users.filter((u) => isAccountsUser(u) && tenantId(u) === tenantId(recorder)).forEach((u) =>
      paymentNotification(u, 'Payment awaiting approval', `${fee.student_name}: ${amountPaid} submitted by ${recorder.full_name}.`, '/accounts/approvals?desk=payments', `payment-submitted:${paymentId}`));
    forwardSubmittedPaymentToOnboarding(paymentRecord, recorder);

    store.reconcileDualLedgers();
    store.persist();
    return paymentRecord;
  }

  /**
   * Counsellor or Staff Updates an Existing Pending Payment
   * Counsellors can update payment details (amount, payment mode, transaction reference, UTR, proof, notes)
   * while the payment is pending accountant approval.
   */
  public updatePayment(
    paymentId: string,
    updates: {
      amount_paid?: number;
      payment_mode?: PaymentMethod;
      payment_date?: string;
      next_due_date?: string | null;
      transaction_reference?: string | null;
      bank_upi_reference?: string;
      payment_proof_url?: string;
      notes?: string;
      installment_id?: string;
      our_bank_profile_id?: string;
      our_bank_name?: string;
      our_bank_account_name?: string;
      our_bank_account_id?: string;
      our_upi_details?: string;
      payment_category?: string;
      server_type?: string;
      server_validity_months?: number;
      server_start_date?: string;
    },
    updaterUserId: string,
    updaterRole = 'counsellor'
  ): StudentPaymentRecord {
    const payment = (store.studentPayments || []).find(
      (p) => p.id === paymentId || p.id === paymentId.replace(/^pay-/, '') || `pay-${p.id}` === paymentId
    );
    if (!payment) throw new Error(`Payment with ID ${paymentId} not found.`);

    const updater = store.users.find((u) => u.id === updaterUserId);
    if (!updater || updater.is_active === false || (payment.recorded_by !== updater.id && !isAccountsUser(updater))) throw new Error('Unauthorized: Only the submitter or Accounts can update this payment.');
    assertSameTenant(updater, payment);
    updaterRole = updater.role;
    const before = structuredClone(payment);

    if (payment.verification_status === 'Verified') {
      throw new Error('Cannot modify an already verified payment. Official receipts and general ledger entries cannot be edited directly.');
    }

    const fee = this.getStudentFeeById(payment.fee_id);
    if (!fee) throw new Error('Associated fee not found.');
    updates = {
      ...updates,
      ...normalizePaymentFields({ ...updates, payment_mode: updates.payment_mode || payment.payment_mode }),
    };
    validatePaymentEntry({ ...payment, ...updates });
    const isAddonCategory = isNonCourseAddonPayment(payment);
    const effectiveCategory = updates.payment_category
      ? normalizePaymentCategory(updates.payment_category)
      : normalizePaymentCategory(payment.payment_category || payment.fee_category);
    if (effectiveCategory === 'SERVER_FEE') {
      const targetServerType = updates.server_type ?? payment.server_type;
      const targetValidityMonths = updates.server_validity_months ?? payment.server_validity_months;
      const targetStartDate = updates.server_start_date ?? payment.server_start_date;
      if (targetServerType !== 'SAP_ECC' && targetServerType !== 'SAP_S4HANA') {
        throw new Error('Server Type (SAP ECC or SAP S/4HANA) is required for Server Fee payments.');
      }
      if (!targetValidityMonths) {
        throw new Error('Server validity duration is required for Server Fee payments.');
      }
      if (!targetStartDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetStartDate)) {
        throw new Error('Valid Server Start Date (YYYY-MM-DD) is required for Server Fee payments.');
      }
      const validatedMonths = validateServerValidityMonths(targetServerType, targetValidityMonths);
      const targetAmt = updates.amount_paid ?? payment.amount_paid;
      const expectedAmt = calculateServerFeeAmount(targetServerType, validatedMonths);
      if (Math.abs(targetAmt - expectedAmt) > 0.01) {
        throw new Error(
          `Invalid Server Fee amount: ${getSapServerTypeLabel(targetServerType)} for ${validatedMonths} month${validatedMonths > 1 ? 's' : ''} must be ₹${expectedAmt.toLocaleString('en-IN')}.`
        );
      }
      payment.server_type = targetServerType;
      payment.server_validity_months = validatedMonths;
      payment.server_start_date = targetStartDate;
      payment.server_expiry_date = addCalendarMonthsYmd(targetStartDate, validatedMonths);
    }
    this.validatePaymentDetails(
      fee,
      updates.amount_paid ?? payment.amount_paid,
      updates.payment_mode === 'Cash' ? undefined : updates.transaction_reference ?? payment.transaction_reference ?? updates.bank_upi_reference ?? payment.bank_upi_reference,
      payment.id,
      isAddonCategory,
      updates.payment_date ?? payment.payment_date
    );

    if (!isAddonCategory) {
      const targetAmt = updates.amount_paid ?? payment.amount_paid;
      const otherPendingAmount = this.getPendingCoursePaymentAmount(fee.id, tenantId(fee), payment.id);
      const approvedRemaining = Number((fee.final_payable - fee.paid_amount).toFixed(2));
      const availableAfterPending = Number((approvedRemaining - otherPendingAmount).toFixed(2));
      if (targetAmt > availableAfterPending) {
        throw new Error(
          `Payment exceeds the remaining balance after pending approvals. (Payment: ₹${Number(targetAmt).toLocaleString('en-IN')}, Fee Total: ₹${Number(fee.final_payable || 0).toLocaleString('en-IN')}, Already Paid: ₹${Number(fee.paid_amount || 0).toLocaleString('en-IN')}, Pending Approval: ₹${otherPendingAmount.toLocaleString('en-IN')}, Available to Record: ₹${Math.max(0, availableAfterPending).toLocaleString('en-IN')})`
        );
      }
    }

    const updaterUser = store.users.find((u) => u.id === updaterUserId);
    const updaterName = updaterUser?.full_name || 'Counsellor';
    const now = new Date().toISOString();

    if (updates.amount_paid !== undefined) {
      const amt = Number(updates.amount_paid);
      if (isNaN(amt) || amt <= 0) {
        throw new Error('Payment amount must be greater than zero.');
      }
      const fee = this.getStudentFeeById(payment.fee_id);
      if (fee && !isAddonCategory && amt > fee.final_payable) {
        throw new Error(`Payment amount (₹${amt}) cannot exceed net payable course fee (₹${fee.final_payable}).`);
      }
      payment.amount_paid = amt;
    }

    if (updates.payment_mode) {
      payment.payment_mode = updates.payment_mode;
    }
    if (updates.payment_date) {
      payment.payment_date = updates.payment_date;
    }
    if ('next_due_date' in updates) {
      const remainingAfterUpdate = Math.max(0, Number((fee.outstanding_amount - payment.amount_paid).toFixed(2)));
      payment.next_due_date = validateNextDueDate({
        nextDueDate: updates.next_due_date,
        paymentDate: payment.payment_date,
        remainingOutstanding: remainingAfterUpdate,
      });
    }
    if (updates.transaction_reference !== undefined) {
      payment.transaction_reference = updates.transaction_reference;
    }
    if (updates.bank_upi_reference !== undefined) {
      payment.bank_upi_reference = updates.bank_upi_reference;
    }
    if (updates.payment_proof_url !== undefined) {
      payment.payment_proof_url = updates.payment_proof_url;
    }
    if (updates.notes !== undefined) {
      payment.notes = updates.notes;
    }
    if (updates.installment_id !== undefined) {
      payment.installment_id = updates.installment_id;
    }
    if (updates.our_bank_profile_id !== undefined) {
      payment.our_bank_profile_id = updates.our_bank_profile_id;
    }
    if (updates.our_bank_name !== undefined) {
      payment.our_bank_name = updates.our_bank_name;
    }
    if (updates.our_bank_account_name !== undefined) {
      payment.our_bank_account_name = updates.our_bank_account_name;
    }
    if (updates.our_bank_account_id !== undefined) {
      payment.our_bank_account_id = updates.our_bank_account_id;
    }
    if (updates.our_upi_details !== undefined) {
      payment.our_upi_details = updates.our_upi_details;
    }

    if (payment.payment_mode === 'Cash') Object.assign(payment, normalizePaymentFields(payment));
    payment.verification_status = 'Pending Verification';
    payment.status = 'Pending Approval';
    payment.updated_at = now;
    payment.updated_by = updaterUserId;
    payment.updated_by_name = updaterName;
    payment.updated_by_role = updaterRole;
    paymentAudit(before.verification_status === 'Rejected' ? 'PAYMENT_RESUBMITTED' : 'PAYMENT_UPDATED', payment, updater, before);
    store.users.filter((u) => isAccountsUser(u) && tenantId(u) === tenantId(updater)).forEach((u) =>
      paymentNotification(u, 'Payment updated for approval', `${payment.student_name}: payment details updated.`, '/accounts/approvals?desk=payments', `payment-updated:${payment.id}:${now}`));

    // Synchronize to legacy store.payments if present
    const legacyP = (store.payments || []).find(
      (p) => p.id === payment.id || `spr-${p.id}` === payment.id || (payment.receipt_number && p.receipt_number === payment.receipt_number)
    );
    if (legacyP) {
      legacyP.amount = payment.amount_paid;
      legacyP.payment_mode = payment.payment_mode;
      legacyP.payment_date = payment.payment_date;
      legacyP.transaction_reference = payment.payment_mode === 'Cash' ? null : payment.transaction_reference || payment.bank_upi_reference;
      legacyP.notes = payment.notes;
      legacyP.status = 'Pending';
    }

    store.reconcileDualLedgers();
    store.persist();

    return payment;
  }

  /**
   * Accountant Verifies a Pending Payment
   * Strict Rule: Separation of duties check
   */
  public verifyPayment(
    paymentId: string,
    accountantUserId: string,
    verificationNotes?: string,
    verification?: ManualPaymentVerification
  ): StudentPaymentRecord {
    const payment = (store.studentPayments || []).find(
      (p) => p.id === paymentId || p.id === paymentId.replace(/^pay-/, '') || `pay-${p.id}` === paymentId
    );
    if (!payment) throw new Error(`Payment with ID ${paymentId} not found.`);

    const legacyPayment = (store.payments || []).find(
      (p) => p.id === paymentId || p.id === `pay-${payment.id}` || p.id === payment.id
    );

    const linkedReceipt = (store.receipts || []).find(
      (r) =>
        r.payment_id === payment.id ||
        r.payment_id === `pay-${payment.id}` ||
        (payment.receipt_number && r.receipt_number === payment.receipt_number)
    );

    const pendingCheck = isPaymentPending({
      status: payment.status,
      verification_status: payment.verification_status,
      receipt_status: (linkedReceipt as any)?.receipt_status || (linkedReceipt?.status === 'Void' ? 'Void' : undefined),
    }) && (!legacyPayment || isPaymentPending({ status: legacyPayment.status, receipt_status: (linkedReceipt as any)?.receipt_status || (linkedReceipt?.status === 'Void' ? 'Void' : undefined) }));

    if (!pendingCheck) {
      throw new Error('Only a payment pending approval can be approved; it may already be verified or rejected.');
    }

    // Separation of duties: If recorded by a counsellor/staff who happens to be this user, enforce check
    if (payment.recorded_by === accountantUserId || legacyPayment?.collected_by === accountantUserId) {
      throw new Error('Separation of duties violation: Payment recorder cannot verify their own payment entry.');
    }

    const accountantUser = store.users.find((u) => u.id === accountantUserId);
    if (
      !accountantUser || accountantUser.is_active === false ||
      (accountantUser.role !== 'accountant' &&
        accountantUser.role !== 'admin' &&
        accountantUser.role !== 'super_admin')
    ) {
      throw new Error('Unauthorized: Only an Accountant can verify student payments.');
    }

    const fee = this.getStudentFeeById(payment.fee_id);
    if (!fee) throw new Error(`Associated fee ${payment.fee_id} not found.`);
    assertSameTenant(accountantUser, payment);
    assertSameTenant(accountantUser, fee);
    if (payment.payment_category === 'SERVER_FEE' && payment.server_type && payment.server_validity_months) {
      const expectedAmt = calculateServerFeeAmount(payment.server_type, payment.server_validity_months);
      if (Math.abs(payment.amount_paid - expectedAmt) > 0.01) {
        throw new Error(
          `Invalid Server Fee amount: ${getSapServerTypeLabel(payment.server_type)} for ${payment.server_validity_months} month(s) must be ₹${expectedAmt.toLocaleString('en-IN')}.`
        );
      }
    }

    this.validatePaymentDetails(
      fee,
      payment.amount_paid,
      payment.payment_mode === 'Cash' ? undefined : payment.transaction_reference || payment.bank_upi_reference,
      payment.id,
      isNonCourseAddonPayment(payment),
      payment.payment_date
    );
    if (store.receipts.some((r) => r.payment_id === payment.id) || store.studentFinancialLedgers.some((l) => l.reference_id === payment.id && l.entry_type === 'Payment Verified')) throw new Error('Payment already has financial entries.');
    const enteredVerification = validateManualPaymentVerification(payment, verification);
    const before = structuredClone(payment);

    const accountantName = accountantUser?.full_name || 'Accountant';
    const now = new Date().toISOString();

    payment.verification_status = 'Verified';
    payment.status = 'Approved';
    payment.verified_by = accountantUserId;
    payment.verified_by_name = accountantName;
    payment.verified_at = now;
    payment.verification_notes = verificationNotes;
    payment.manual_verification = enteredVerification;

    if (enteredVerification.receiving_bank_profile_id) {
      payment.verified_bank_profile_id = enteredVerification.receiving_bank_profile_id;
      const authorizedAccounts = getAuthorizedBankAccounts(undefined, { includePending: false });
      const matchedAccount = authorizedAccounts.find((a) => a.id === enteredVerification.receiving_bank_profile_id);
      if (matchedAccount) {
        payment.verified_our_bank_name = matchedAccount.bank_name;
        payment.verified_our_bank_account_name = matchedAccount.account_holder_name;
        payment.verified_our_bank_account_id = matchedAccount.account_number;
        payment.verified_our_upi_details = matchedAccount.upi_id;
      }
    }
    if (enteredVerification.bank_account_discrepancy_reason) {
      payment.bank_account_discrepancy_reason = enteredVerification.bank_account_discrepancy_reason;
    }

    this.finalizeVerifiedPayment(payment, fee, accountantUserId, accountantName);
    paymentAudit('PAYMENT_APPROVED', payment, accountantUser, before);
    forwardApprovedPaymentToOnboarding(payment, accountantUser);
    const recorder = store.users.find((u) => u.id === payment.recorded_by && tenantId(u) === tenantId(payment));
    if (recorder) {
      const approvedUrl =
        recorder.role === 'counsellor' || recorder.role === 'counsellor_lead'
          ? `/students/${encodeURIComponent(payment.admission_number || payment.student_id)}?tab=fees`
          : `/accounts/approvals?desk=payments&status=Verified&paymentId=${encodeURIComponent(payment.id)}`;
      paymentNotification(
        recorder,
        'Payment approved',
        `${payment.student_name}: payment approved and receipt ${payment.receipt_number} generated.`,
        approvedUrl,
        `payment-approved:${payment.id}`
      );
    }

    store.reconcileDualLedgers();
    store.persist();
    return payment;
  }

  /**
   * Accountant Rejects a Payment Entry
   */
  public rejectPayment(
    paymentId: string,
    accountantUserId: string,
    rejectionReason: string
  ): StudentPaymentRecord {
    if (!rejectionReason || !rejectionReason.trim()) {
      throw new Error('A rejection reason is mandatory.');
    }

    const payment = (store.studentPayments || []).find(
      (p) => p.id === paymentId || p.id === paymentId.replace(/^pay-/, '') || `pay-${p.id}` === paymentId
    );
    if (!payment) throw new Error(`Payment with ID ${paymentId} not found.`);

    const legacyPayment = (store.payments || []).find(
      (p) => p.id === paymentId || p.id === `pay-${payment.id}` || p.id === payment.id
    );

    const linkedReceipt = (store.receipts || []).find(
      (r) =>
        r.payment_id === payment.id ||
        r.payment_id === `pay-${payment.id}` ||
        (payment.receipt_number && r.receipt_number === payment.receipt_number)
    );

    const pendingCheck = isPaymentPending({
      status: payment.status,
      verification_status: payment.verification_status,
      receipt_status: (linkedReceipt as any)?.receipt_status || (linkedReceipt?.status === 'Void' ? 'Void' : undefined),
    }) && (!legacyPayment || isPaymentPending({ status: legacyPayment.status, receipt_status: (linkedReceipt as any)?.receipt_status || (linkedReceipt?.status === 'Void' ? 'Void' : undefined) }));

    if (!pendingCheck) {
      throw new Error('Cannot reject an already verified payment. Please process a refund or adjustment note.');
    }

    const accountantUser = store.users.find((u) => u.id === accountantUserId);
    if (
      !accountantUser || accountantUser.is_active === false ||
      (accountantUser.role !== 'accountant' &&
        accountantUser.role !== 'admin' &&
        accountantUser.role !== 'super_admin')
    ) {
      throw new Error('Unauthorized: Only an Accountant can reject student payments.');
    }
    const accountantName = accountantUser?.full_name || 'Accountant';

    assertSameTenant(accountantUser, payment);
    if (payment.recorded_by === accountantUserId || legacyPayment?.collected_by === accountantUserId) {
      throw new Error('Separation of duties violation: Submitter cannot reject their own payment.');
    }
    const before = structuredClone(payment);

    payment.verification_status = 'Rejected';
    payment.status = 'Rejected';
    payment.rejection_reason = rejectionReason.trim();
    payment.rejected_by = accountantUserId;
    payment.rejected_at = new Date().toISOString();
    payment.verification_notes = `Rejected by ${accountantName}: ${rejectionReason}`;
    paymentAudit('PAYMENT_REJECTED', payment, accountantUser, before);
    const linkedAdmission = (store.admissions || []).find(
      (a) =>
        (payment.enrollment_id && a.id === payment.enrollment_id) ||
        (payment.admission_number && a.admission_number === payment.admission_number) ||
        (payment.student_id && a.student_id === payment.student_id)
    );
    const linkedLead = linkedAdmission?.lead_id
      ? (store.leads || []).find((l) => l.id === linkedAdmission.lead_id)
      : undefined;
    const recipientIds = new Set<string>(
      [
        payment.recorded_by,
        linkedAdmission?.counsellor_id,
        payment.counsellor_id,
        linkedLead?.counsellor_id,
      ].filter((id): id is string => Boolean(id && String(id).trim()))
    );
    const adminRejectUrl = `/accounts/approvals?desk=payments&status=Rejected&paymentId=${encodeURIComponent(payment.id)}`;
    const salesRejectUrl = `/students/${encodeURIComponent(payment.admission_number || payment.student_id)}?recordPayment=1`;
    for (const recipientId of recipientIds) {
      const recipient = store.users.find(
        (u) => u.id === recipientId && u.is_active !== false && tenantId(u) === tenantId(payment)
      );
      if (recipient) {
        const targetUrl =
          recipient.role === 'counsellor' || recipient.role === 'counsellor_lead'
            ? salesRejectUrl
            : adminRejectUrl;
        paymentNotification(
          recipient,
          'Payment returned for correction',
          `${payment.student_name}: ${rejectionReason.trim()}`,
          targetUrl,
          `payment-rejected:${payment.id}:${payment.rejected_at}`
        );
      }
    }

    if (store.payments) {
      const legacyPayment = store.payments.find(
        (p) => p.id === payment.id || p.id === `pay-${payment.id}` || (payment.receipt_number && p.receipt_number === payment.receipt_number)
      );
      if (legacyPayment) {
        legacyPayment.status = 'Failed';
        legacyPayment.notes = `Rejected: ${rejectionReason.trim()}`;
      }
    }

    store.reconcileDualLedgers();
    store.persist();
    return payment;
  }

  private activateOrExtendSapAllocationForPayment(
    payment: StudentPaymentRecord,
    fee: StudentFee,
    verifierUserId: string
  ): void {
    applyVerifiedServerFeePayment(payment, fee, verifierUserId);
  }

  /**
   * Finalize a verified payment: update fee paid/outstanding, ledger, and issue a payment receipt
   */
  private getPendingCoursePaymentAmount(feeId: string, tenant: string, excludePaymentId?: string): number {
    return Number(
      (store.studentPayments || [])
        .filter(
          (p) =>
            p.id !== excludePaymentId &&
            tenantId(p) === tenant &&
            p.fee_id === feeId &&
            !isNonCourseAddonPayment(p) &&
            isPaymentPending({ status: p.status, verification_status: p.verification_status })
        )
        .reduce((sum, p) => sum + Number(p.amount_paid || 0), 0)
        .toFixed(2)
    );
  }

  private validatePaymentDetails(
    fee: StudentFee,
    amount: number,
    reference?: string,
    excludeId?: string,
    isAddonCategory = false,
    paymentDate?: string
  ): void {
    const student = store.students.find((s) => s.id === fee.student_id);
    if (!student || tenantId(student) !== tenantId(fee)) throw new Error('Student does not belong to this tenant.');
    if (!fee.is_payable || fee.approval_status !== 'Approved') throw new Error('Fee must be approved before collecting payment.');
    if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) throw new Error('Payment amount must be positive with at most two decimal places.');
    const availableBalance = Number((fee.final_payable - fee.paid_amount).toFixed(2));
    if (!isAddonCategory && amount > availableBalance) {
      throw new Error(
        `Payment exceeds the outstanding fee balance. (Payment: ₹${amount.toLocaleString('en-IN')}, Fee Total: ₹${Number(fee.final_payable || 0).toLocaleString('en-IN')}, Already Paid: ₹${Number(fee.paid_amount || 0).toLocaleString('en-IN')}, Remaining: ₹${Math.max(0, availableBalance).toLocaleString('en-IN')})`
      );
    }
    const normalizedRef = reference?.trim().toLowerCase();
    const normalizedDate = paymentDate ? paymentDate.split('T')[0].trim() : '';
    if (
      normalizedRef &&
      store.studentPayments.some((p) => {
        if (p.id === excludeId) return false;
        if (tenantId(p) !== tenantId(fee)) return false;
        if (p.verification_status === 'Rejected' || p.status === 'Rejected') return false;
        const existingRef = (p.transaction_reference || p.bank_upi_reference)?.trim().toLowerCase();
        if (existingRef !== normalizedRef) return false;
        // Allow shared 5-digit references across different students, amounts, or dates.
        // Block only exact duplicates (same student + same amount + same payment date).
        const sameStudent = p.student_id === fee.student_id;
        const sameAmount = Math.abs(Number(p.amount_paid || 0) - amount) < 0.01;
        const existingDate = (p.payment_date || '').split('T')[0].trim();
        const sameDate = !normalizedDate || !existingDate || existingDate === normalizedDate;
        return sameStudent && sameAmount && sameDate;
      })
    ) {
      throw new Error('Duplicate transaction reference. An identical payment (same student, reference, amount, and date) already exists.');
    }

  }

  private finalizeVerifiedPayment(
    payment: StudentPaymentRecord,
    fee: StudentFee,
    verifierUserId: string,
    verifierName: string
  ): void {
    const now = new Date().toISOString();
    const isAddonFee = isNonCourseAddonPayment(payment);

    // 1. Update StudentFee balances (ONLY for course admission fees; Server Fee / Rejoining Fee do not reduce course balance)
    if (!isAddonFee) {
      fee.paid_amount = Number((fee.paid_amount + payment.amount_paid).toFixed(2));
      fee.outstanding_amount = Math.max(0, Number((fee.final_payable - fee.paid_amount).toFixed(2)));
      fee.updated_at = now;
    }

    // 1b. Synchronize with Legacy StudentFeeAccount
    if (!store.feeAccounts) store.feeAccounts = [];
    let feeAccount = store.feeAccounts.find(
      (fa) =>
        tenantId(fa) === tenantId(fee) && fa.student_id === fee.student_id &&
        (fee.fee_account_id ? fa.id === fee.fee_account_id :
          fee.enrollment_id ? fa.admission_id === fee.enrollment_id :
            fee.course_id ? fa.course_id === fee.course_id : fa.id === `fa-${fee.id}`)
    );

    if (feeAccount) {
      if (!isAddonFee) {
        feeAccount.paid_amount = Number((feeAccount.paid_amount + payment.amount_paid).toFixed(2));
        feeAccount.outstanding_amount = Math.max(0, Number((feeAccount.net_payable - feeAccount.paid_amount).toFixed(2)));
        feeAccount.status = feeAccount.outstanding_amount === 0 ? 'Paid' : 'Partially Paid';
        feeAccount.updated_at = now;
      }
    } else {
      feeAccount = {
        tenant_id: tenantId(fee),
        id: `fa-${fee.id}`,
        student_id: fee.student_id,
        student_name: fee.student_name,
        admission_id: fee.enrollment_id || fee.admission_number,
        course_id: fee.course_id || 'crs-general',
        course_name: fee.course_name || fee.fee_category,
        original_fee: fee.proposed_fee,
        discount: fee.discount_amount,
        discount_reason: fee.discount_reason,
        net_payable: fee.final_payable,
        paid_amount: fee.paid_amount,
        outstanding_amount: fee.outstanding_amount,
        payment_plan: fee.payment_plan,
        status: fee.outstanding_amount === 0 ? 'Paid' : (fee.paid_amount > 0 ? 'Partially Paid' : 'Unpaid'),
        created_at: fee.created_at,
        updated_at: now,
      };
      store.feeAccounts.push(feeAccount);
    }

    // 1c. Reconcile Installments (B06)
    if (!store.installments) store.installments = [];
    if (!isAddonFee && payment.installment_id) {
      const targetInst = store.installments.find(
        (i) =>
          i.id === payment.installment_id &&
          (i.fee_account_id === fee.id ||
            i.fee_account_id === fee.fee_account_id ||
            (i as any).student_fee_id === fee.id ||
            (i as any).student_id === fee.student_id) &&
          tenantId(i) === tenantId(fee)
      );
      if (targetInst) {
        targetInst.paid_amount = Number(((targetInst.paid_amount || 0) + payment.amount_paid).toFixed(2));
        targetInst.status = targetInst.paid_amount >= targetInst.amount ? 'Paid' : 'Partial';
        targetInst.paid_date = payment.payment_date;
      }
    }

    // 1d. Synchronize with Student Profile
    const student = store.students.find((s) => s.id === fee.student_id);
    if (student && !isAddonFee) {
      student.paid_amount = Number(((student.paid_amount || 0) + payment.amount_paid).toFixed(2));
      student.outstanding_amount = Math.max(0, Number(((student.outstanding_amount || 0) - payment.amount_paid).toFixed(2)));
      student.updated_at = now;
    }

    // 1d-bis. Activate or extend SAP Server Allocation only upon accountant approval
    if (payment.payment_category === 'SERVER_FEE' && payment.server_type && payment.server_validity_months) {
      this.activateOrExtendSapAllocationForPayment(payment, fee, verifierUserId);
    }

    // 1e. Synchronize Next Payment Due Date & Audit Trail
    const previousDueDate = fee.next_due_date || fee.first_due_date || null;
    payment.previous_due_date = previousDueDate;
    const linkedAdmission = (store.admissions || []).find(
      (a) =>
        a.id === fee.enrollment_id ||
        (student?.admission_id && a.id === student.admission_id) ||
        (fee.admission_number && a.admission_number === fee.admission_number)
    );
    if (!isAddonFee && fee.outstanding_amount <= 0) {
      fee.next_due_date = null;
      if (feeAccount) {
        feeAccount.next_due_date = null;
        feeAccount.due_date = null;
      }
      if (linkedAdmission) {
        linkedAdmission.fee_due_date = undefined;
      }
      if (previousDueDate) {
        if (!store.auditLogs) store.auditLogs = [];
        store.auditLogs.unshift({
          id: `audit-due-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          tenant_id: tenantId(fee),
          user_id: verifierUserId,
          user_name: verifierName,
          user_role: 'accountant',
          action: 'PAYMENT_DUE_DATE_UPDATED',
          module: 'Finance',
          record_id: fee.id,
          old_value: { next_due_date: previousDueDate },
          new_value: { next_due_date: null, payment_id: payment.id, reason: 'Paid in full' },
          created_at: now,
        });
      }
    } else if (payment.next_due_date) {
      fee.next_due_date = payment.next_due_date;
      fee.first_due_date = payment.next_due_date;
      if (feeAccount) {
        feeAccount.next_due_date = payment.next_due_date;
        feeAccount.due_date = payment.next_due_date;
      }
      if (linkedAdmission) {
        linkedAdmission.fee_due_date = payment.next_due_date;
      }
      if (!store.auditLogs) store.auditLogs = [];
      store.auditLogs.unshift({
        id: `audit-due-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        tenant_id: tenantId(fee),
        user_id: verifierUserId,
        user_name: verifierName,
        user_role: 'accountant',
        action: 'PAYMENT_DUE_DATE_UPDATED',
        module: 'Finance',
        record_id: fee.id,
        old_value: { next_due_date: previousDueDate },
        new_value: { next_due_date: payment.next_due_date, payment_id: payment.id },
        created_at: now,
      });
    }

    // 2. Generate Official Receipt with monotonic collision-proof sequence (B10)
    const receiptYear = new Date().getFullYear();
    const receiptPrefix = `REC-${receiptYear}-`;
    // The live workflow snapshot may not contain historical official receipts.
    // Include receipt numbers held by both payment representations as well.
    // The database unique constraints and transaction CAS remain final safeguards.
    const allocatedReceiptNumbers = new Set<string>();
    const addReceiptNumber = (number: string | null | undefined) => {
      if (number && /^REC-\d{4}-\d{6,}$/.test(number)) {
        allocatedReceiptNumbers.add(number);
      }
    };

    for (const r of store.receipts || []) {
      if (tenantId(r) === tenantId(fee)) addReceiptNumber(r.receipt_number);
    }
    for (const p of store.payments || []) {
      if (tenantId(p) === tenantId(fee)) addReceiptNumber(p.receipt_number);
    }
    for (const p of store.studentPayments || []) {
      if (tenantId(p) === tenantId(fee)) addReceiptNumber(p.receipt_number);
    }

    let maxReceiptSeq = getReceiptSequenceFloor(receiptYear);
    for (const number of allocatedReceiptNumbers) {
      if (!number.startsWith(receiptPrefix)) continue;
      const seq = Number(number.slice(receiptPrefix.length));
      if (Number.isSafeInteger(seq) && seq > maxReceiptSeq) {
        maxReceiptSeq = seq;
      }
    }
    let nextSeq = maxReceiptSeq + 1;
    let receiptNumber = `${receiptPrefix}${String(nextSeq).padStart(6, '0')}`;
    while (allocatedReceiptNumbers.has(receiptNumber)) {
      nextSeq++;
      receiptNumber = `${receiptPrefix}${String(nextSeq).padStart(6, '0')}`;
    }
    payment.receipt_number = receiptNumber;

    const receiptDetails = receiptAmounts(payment.amount_paid);

    const receipt = {
      tenant_id: tenantId(fee),
      institute_id: payment.institute_id ?? fee.institute_id ?? student?.institute_id ?? null,
      id: `rcpt-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      receipt_number: receiptNumber,
      payment_id: payment.id,
      student_id: fee.student_id,
      student_name: fee.student_name,
      admission_number: fee.admission_number,
      payment_category: payment.payment_category || normalizePaymentCategory(payment.fee_category),
      fee_category: payment.fee_category || fee.fee_category,
      ...(payment.server_type ? {
        server_type: payment.server_type,
        server_validity_months: payment.server_validity_months,
        server_start_date: payment.server_start_date,
        server_expiry_date: payment.server_expiry_date,
        sap_allocation_id: payment.sap_allocation_id,
      } : {}),
      course_name: isAddonFee
        ? `${fee.course_name || fee.sap_module || fee.fee_category} — ${payment.server_type ? `${getSapServerTypeLabel(payment.server_type)} (${payment.server_validity_months}m)` : payment.fee_category || getPaymentCategoryLabel(payment.payment_category)}`
        : fee.course_name || fee.sap_module || fee.fee_category,
      payment_amount: payment.amount_paid,
      payment_mode: payment.payment_mode,
      transaction_reference: payment.payment_mode === 'Cash' ? null : payment.transaction_reference || payment.bank_upi_reference,
      payment_date: payment.payment_date,
      our_bank_name: payment.verified_our_bank_name || payment.our_bank_name,
      our_bank_account_name: payment.verified_our_bank_account_name || payment.our_bank_account_name,
      our_bank_account_id: payment.verified_our_bank_account_id || payment.our_bank_account_id,
      our_upi_details: payment.verified_our_upi_details || payment.our_upi_details,
      remaining_balance: fee.outstanding_amount,
      authorized_by: verifierName,
      issued_by: verifierUserId,
      institute_name:
        payment.institute_name ||
        fee.institute_name ||
        student?.institute_name ||
        store.settings?.institute_name ||
        'Next-Gen ERP Solutions',
      institute_address: resolveInstituteAddress(store.settings?.address),
      institute_phone: store.settings?.phone || '+91 98765 43210',
      institute_gst: store.settings?.gst_number || '',
      logo_url: store.settings?.logo_url || OFFICIAL_LOGO_PATH,
      terms_and_conditions: OFFICIAL_RECEIPT_TERMS_TEXT,
      supply_type: receiptDetails.supply_type,
      place_of_supply: receiptDetails.place_of_supply,
      place_of_supply_code: receiptDetails.place_of_supply_code,
      sac_code: receiptDetails.sac_code,
      taxable_amount: receiptDetails.taxable_amount,
      cgst_rate: receiptDetails.cgst_rate,
      cgst_amount: receiptDetails.cgst_amount,
      sgst_rate: receiptDetails.sgst_rate,
      sgst_amount: receiptDetails.sgst_amount,
      igst_rate: receiptDetails.igst_rate,
      igst_amount: receiptDetails.igst_amount,
      total_tax: receiptDetails.total_tax,
      is_reverse_charge: false,
      irn: receiptDetails.irn,
      ack_no: receiptDetails.ack_no,
      ack_date: receiptDetails.ack_date,
      created_at: now,
    };

    if (!store.receipts) store.receipts = [];
    store.receipts.push(receipt);

    // 2b. Synchronize with Legacy Payments Store
    if (!store.payments) store.payments = [];
    const existingLegacyPayment = store.payments.find(
      (p) => p.id === payment.id || p.id === `pay-${payment.id}` || (payment.receipt_number && p.receipt_number === payment.receipt_number)
    );
    if (!existingLegacyPayment) {
      const legacyPayment: Payment = {
        tenant_id: tenantId(fee),
        id: payment.id.startsWith('pay-') ? payment.id : `pay-${payment.id}`,
        receipt_number: receiptNumber,
        student_id: fee.student_id,
        student_name: fee.student_name,
        admission_number: fee.admission_number,
        fee_account_id: feeAccount.id,
        installment_id: undefined,
        course_id: fee.course_id || feeAccount.course_id,
        course_name: fee.course_name || feeAccount.course_name,
        payment_category: payment.payment_category || normalizePaymentCategory(payment.fee_category),
        fee_category: payment.fee_category || fee.fee_category,
        ...(payment.server_type ? {
          server_type: payment.server_type,
          server_validity_months: payment.server_validity_months,
          server_start_date: payment.server_start_date,
          server_expiry_date: payment.server_expiry_date,
          sap_allocation_id: payment.sap_allocation_id,
        } : {}),
        amount: payment.amount_paid,
        payment_date: payment.payment_date,
        payment_mode: payment.payment_mode,
        transaction_reference: payment.payment_mode === 'Cash' ? null : payment.transaction_reference || payment.bank_upi_reference,
        our_bank_name: payment.verified_our_bank_name || payment.our_bank_name,
        our_bank_account_name: payment.verified_our_bank_account_name || payment.our_bank_account_name,
        our_bank_account_id: payment.verified_our_bank_account_id || payment.our_bank_account_id,
        our_upi_details: payment.verified_our_upi_details || payment.our_upi_details,
        status: 'Success',
        collected_by: payment.recorded_by,
        collected_by_name: payment.recorded_by_name,
        notes: payment.notes,
        created_at: now,
      };
      store.payments.unshift(legacyPayment);
    } else {
      Object.assign(existingLegacyPayment, {
        amount: payment.amount_paid, receipt_number: receiptNumber, status: 'Success',
        payment_category: payment.payment_category || normalizePaymentCategory(payment.fee_category),
        fee_category: payment.fee_category || fee.fee_category,
        ...(payment.server_type ? {
          server_type: payment.server_type,
          server_validity_months: payment.server_validity_months,
          server_start_date: payment.server_start_date,
          server_expiry_date: payment.server_expiry_date,
          sap_allocation_id: payment.sap_allocation_id,
        } : {}),
        payment_mode: payment.payment_mode, payment_date: payment.payment_date,
        transaction_reference: payment.payment_mode === 'Cash' ? null : payment.transaction_reference || payment.bank_upi_reference,
        our_bank_name: payment.verified_our_bank_name || payment.our_bank_name,
        our_bank_account_name: payment.verified_our_bank_account_name || payment.our_bank_account_name,
        our_bank_account_id: payment.verified_our_bank_account_id || payment.our_bank_account_id,
        our_upi_details: payment.verified_our_upi_details || payment.our_upi_details,
        notes: payment.notes,
      });
    }

    // 3. Post to Student Financial Ledger
    this.recordLedgerEntry({
      student_id: fee.student_id,
      entry_date: payment.payment_date,
      entry_type: 'Payment Verified',
      fee_category: payment.fee_category || fee.fee_category,
      reference_type: fee.reference_type,
      reference_id: payment.id,
      debit: 0,
      credit: payment.amount_paid,
      description: `Verified ${payment.payment_mode} payment (${receiptNumber}) for ${payment.fee_category || fee.fee_category}`,
      recorded_by: verifierUserId,
      receipt_id: receipt.id,
    });
  }

  /**
   * Process Student Refund Request
   */
  public requestRefund(input: {
    student_id: string;
    fee_id: string;
    payment_id: string;
    refund_amount: number;
    refund_reason: string;
    requested_by: string;
  }): StudentRefundRequest {
    const student = store.students.find((s) => s.id === input.student_id);
    if (!student) throw new Error('Student not found.');

    const user = store.users.find((u) => u.id === input.requested_by);
    const now = new Date().toISOString();

    const refund: StudentRefundRequest = {
      id: `ref-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      student_id: student.id,
      student_name: student.full_name,
      fee_id: input.fee_id,
      payment_id: input.payment_id,
      refund_amount: input.refund_amount,
      refund_reason: input.refund_reason,
      requested_by: input.requested_by,
      requested_by_name: user?.full_name || 'Staff',
      requested_at: now,
      status: 'Requested',
      created_at: now,
    };

    if (!store.studentRefunds) store.studentRefunds = [];
    store.studentRefunds.unshift(refund);
    store.persist();
    return refund;
  }

  /**
   * Approve & Process Student Refund
   */
  public processRefund(
    refundId: string,
    accountantUserId: string,
    transactionReference: string
  ): StudentRefundRequest {
    const refund = (store.studentRefunds || []).find((r) => r.id === refundId);
    if (!refund) throw new Error(`Refund ${refundId} not found.`);

    if (refund.requested_by === accountantUserId) {
      throw new Error('Separation of duties violation: Submitter cannot approve their own refund request.');
    }

    const user = store.users.find((u) => u.id === accountantUserId);
    const now = new Date().toISOString();

    refund.status = 'Processed';
    refund.approved_by = accountantUserId;
    refund.approved_by_name = user?.full_name || 'Accountant';
    refund.approved_at = now;
    refund.processed_by = accountantUserId;
    refund.processed_by_name = user?.full_name || 'Accountant';
    refund.processed_at = now;
    refund.transaction_reference = transactionReference;

    // Post refund to financial ledger
    this.recordLedgerEntry({
      student_id: refund.student_id,
      entry_date: now.split('T')[0],
      entry_type: 'Refund Processed',
      fee_category: 'Refund',
      reference_type: 'General',
      reference_id: refund.id,
      debit: refund.refund_amount,
      credit: 0,
      description: `Refund processed: ${refund.refund_reason} (Txn: ${transactionReference})`,
      recorded_by: accountantUserId,
    });

    // Dual-Ledger Sync: Adjust balances on StudentFee, StudentFeeAccount, and Student Profile
    const fee = (store.studentFees || []).find((f) => f.id === refund.fee_id);
    if (fee) {
      fee.paid_amount = Math.max(0, Number((fee.paid_amount - refund.refund_amount).toFixed(2)));
      fee.outstanding_amount = Math.min(fee.final_payable, Number((fee.outstanding_amount + refund.refund_amount).toFixed(2)));
      fee.updated_at = now;
    }
    const feeAccount = (store.feeAccounts || []).find((fa) => fa.student_id === refund.student_id);
    if (feeAccount) {
      feeAccount.paid_amount = Math.max(0, Number((feeAccount.paid_amount - refund.refund_amount).toFixed(2)));
      feeAccount.outstanding_amount = Math.min(feeAccount.net_payable, Number((feeAccount.outstanding_amount + refund.refund_amount).toFixed(2)));
      feeAccount.status = feeAccount.paid_amount === 0 ? 'Unpaid' : 'Partially Paid';
      feeAccount.updated_at = now;
    }
    const student = (store.students || []).find((s) => s.id === refund.student_id);
    if (student) {
      student.paid_amount = Math.max(0, Number(((student.paid_amount || 0) - refund.refund_amount).toFixed(2)));
      student.outstanding_amount = Math.min(student.total_fee || 0, Number(((student.outstanding_amount || 0) + refund.refund_amount).toFixed(2)));
      student.updated_at = now;
    }

    store.persist();
    return refund;
  }

  /**
   * Get Student Financial Summary & Clearance
   */
  public getStudentFinancialSummary(studentId: string): {
    student_id: string;
    student_name: string;
    total_approved_fees: number;
    total_paid_verified: number;
    total_pending_verification: number;
    outstanding_balance: number;
    status: StudentFinancialStatus;
    fees: StudentFee[];
    payments: StudentPaymentRecord[];
    ledger_entries: StudentFinancialLedgerEntry[];
    is_cleared: boolean;
  } {
    const student = store.students.find((s) => s.id === studentId);
    const fees = (store.studentFees || []).filter((f) => f.student_id === studentId);
    const payments = (store.studentPayments || []).filter((p) => p.student_id === studentId);
    const ledger = this.getStudentLedgerEntries(studentId);

    const approvedFees = fees.filter((f) => f.approval_status === 'Approved');
    const totalApprovedFees = approvedFees.reduce((acc, curr) => acc + curr.final_payable, 0);

    const verifiedPayments = payments.filter((p) => p.verification_status === 'Verified');
    const totalPaidVerified = verifiedPayments.reduce((acc, curr) => acc + curr.amount_paid, 0);

    const pendingPayments = payments.filter(
      (p) => p.verification_status === 'Pending Verification'
    );
    const totalPendingVerification = pendingPayments.reduce(
      (acc, curr) => acc + curr.amount_paid,
      0
    );

    const outstandingBalance = Math.max(0, totalApprovedFees - totalPaidVerified);

    let status: StudentFinancialStatus = 'No Fee Created';
    if (fees.length === 0) {
      status = 'No Fee Created';
    } else if (approvedFees.length === 0 && fees.some((f) => f.approval_status === 'Pending Accountant Approval')) {
      status = 'Approval Pending';
    } else if (totalPendingVerification > 0 && outstandingBalance <= totalPendingVerification) {
      status = 'Payment Verification Pending';
    } else if (outstandingBalance === 0 && totalApprovedFees > 0) {
      status = 'Financially Cleared';
    } else if (totalPaidVerified > 0) {
      status = 'Partially Paid';
    } else if (approvedFees.length > 0) {
      status = 'Payment Pending';
    }

    const isCleared = outstandingBalance === 0 && totalApprovedFees > 0;

    return {
      student_id: studentId,
      student_name: student?.full_name || 'Student',
      total_approved_fees: totalApprovedFees,
      total_paid_verified: totalPaidVerified,
      total_pending_verification: totalPendingVerification,
      outstanding_balance: outstandingBalance,
      status,
      fees,
      payments,
      ledger_entries: ledger,
      is_cleared: isCleared,
    };
  }

  /**
   * Universal Financial Clearance Gate for Placement, Certificates, Exams, etc.
   */
  public checkFinancialClearance(
    studentId: string,
    module?: 'course_access' | 'placement_eligibility' | 'certificate_generation' | 'exam_access' | 'project_access' | 'batch_transfer'
  ): {
    is_cleared: boolean;
    outstanding_balance: number;
    total_approved_fees: number;
    total_paid_verified: number;
    reasons: string[];
  } {
    const summary = this.getStudentFinancialSummary(studentId);
    const settings = store.financeSettings;

    const reasons: string[] = [];

    // Check if clearance rule is enabled for this module
    const isRuleActive =
      !module || !settings?.clearance_rules || settings.clearance_rules[module] !== false;

    if (summary.total_approved_fees === 0) {
      reasons.push('No approved fee plan has been configured by Finance.');
    } else if (summary.outstanding_balance > 0) {
      reasons.push(
        `Outstanding balance of ₹${summary.outstanding_balance.toLocaleString('en-IN')} pending settlement.`
      );
    }

    if (summary.total_pending_verification > 0) {
      reasons.push(
        `Payment of ₹${summary.total_pending_verification.toLocaleString('en-IN')} is awaiting Accountant verification.`
      );
    }

    const isCleared = isRuleActive ? summary.outstanding_balance === 0 && summary.total_approved_fees > 0 : true;

    return {
      is_cleared: isCleared,
      outstanding_balance: summary.outstanding_balance,
      total_approved_fees: summary.total_approved_fees,
      total_paid_verified: summary.total_paid_verified,
      reasons,
    };
  }

  /**
   * Get Student Financial Ledger with computed running balance
   */
  public getStudentLedgerEntries(studentId: string): StudentFinancialLedgerEntry[] {
    const entries = [...(store.studentFinancialLedgers || [])]
      .filter((e) => e.student_id === studentId)
      .sort((a, b) => new Date(a.entry_date).getTime() - new Date(b.entry_date).getTime());

    let runningBalance = 0;
    return entries.map((e) => {
      runningBalance += e.debit - e.credit;
      return {
        ...e,
        running_balance: runningBalance,
      };
    });
  }

  /**
   * Internal Helper: Append to Student Financial Ledger
   */
  private recordLedgerEntry(entry: {
    student_id: string;
    entry_date: string;
    entry_type: StudentFinancialLedgerEntry['entry_type'];
    fee_category: string;
    reference_type: string;
    reference_id: string;
    debit: number;
    credit: number;
    description: string;
    recorded_by: string;
    receipt_id?: string;
  }): StudentFinancialLedgerEntry {
    const id = `sfl-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const newEntry: StudentFinancialLedgerEntry = {
      tenant_id: tenantId(store.students.find((s) => s.id === entry.student_id) || {}),
      id,
      ...entry,
      running_balance: 0, // Computed dynamically in getStudentLedgerEntries
      created_at: new Date().toISOString(),
    };

    if (!store.studentFinancialLedgers) store.studentFinancialLedgers = [];
    store.studentFinancialLedgers.push(newEntry);
    return newEntry;
  }

  /**
   * Internal Helper: Append to Fee Approval History
   */
  private recordApprovalHistory(history: {
    fee_id: string;
    student_id: string;
    action: FeeApprovalHistory['action'];
    actor_id: string;
    actor_name: string;
    actor_role: string;
    old_status?: FeeApprovalStatus;
    new_status: FeeApprovalStatus;
    amount_snapshot: number;
    discount_snapshot: number;
    reason?: string;
    notes?: string;
  }): void {
    const id = `fah-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const historyItem: FeeApprovalHistory = {
      id,
      ...history,
      timestamp: new Date().toISOString(),
    };

    if (!store.feeApprovalHistories) store.feeApprovalHistories = [];
    store.feeApprovalHistories.push(historyItem);
  }

  /**
   * Void Receipt & Issue Credit Note
   * Reverses financial payment, restores student outstanding balance, updates ledger, and issues Credit Note.
   */
  public voidReceipt(
    receiptId: string,
    accountantUserId: string,
    reason: string,
    amountToReverse?: number
  ): { receipt: Receipt; creditNoteNumber: string; reversedAmount: number } {
    if (!reason || !reason.trim()) {
      throw new Error('A mandatory reason is required to void an official receipt and issue a Credit Note.');
    }

    const accountantUser = store.users.find((u) => u.id === accountantUserId);
    if (
      !accountantUser ||
      (accountantUser.role !== 'accountant' &&
        accountantUser.role !== 'admin' &&
        accountantUser.role !== 'super_admin')
    ) {
      throw new Error('Unauthorized: Only an Accountant or Administrator can void official receipts.');
    }

    const receipt = (store.receipts || []).find((r) => r.id === receiptId || r.receipt_number === receiptId);
    if (!receipt) throw new Error(`Receipt with ID ${receiptId} not found.`);

    const originalAmount = receipt.original_amount ?? receipt.payment_amount;
    const previouslyReversed = receipt.reversed_amount ?? 0;
    const remainingReversible = Number((originalAmount - previouslyReversed).toFixed(2));

    if (remainingReversible <= 0 || receipt.status === 'Void') {
      throw new Error('This receipt has already been fully reversed / voided.');
    }

    let reverseAmount: number;
    if (amountToReverse !== undefined && amountToReverse !== null) {
      if (!Number.isFinite(amountToReverse) || amountToReverse <= 0) {
        throw new Error('Amount to reverse must be greater than zero.');
      }
      if (amountToReverse > remainingReversible) {
        throw new Error(
          `Amount to reverse (₹${amountToReverse}) cannot exceed remaining reversible balance (₹${remainingReversible}).`
        );
      }
      reverseAmount = Number(amountToReverse.toFixed(2));
    } else {
      reverseAmount = remainingReversible;
    }

    const now = new Date().toISOString();
    const accountantName = accountantUser.full_name || 'Accountant';
    const cnPrefix = `CN-${new Date().getFullYear()}-`;
    let maxCnSeq = 0;
    for (const r of store.receipts || []) {
      if (r.credit_note_number?.startsWith(cnPrefix)) {
        const numPart = parseInt(r.credit_note_number.slice(cnPrefix.length), 10);
        if (!Number.isNaN(numPart) && numPart > maxCnSeq) {
          maxCnSeq = numPart;
        }
      }
    }
    const creditNoteNumber = `${cnPrefix}${String(maxCnSeq + 1).padStart(4, '0')}`;

    const newReversedTotal = Number((previouslyReversed + reverseAmount).toFixed(2));
    const isFullReversal = newReversedTotal >= originalAmount;

    receipt.original_amount = originalAmount;
    receipt.reversed_amount = newReversedTotal;
    receipt.status = isFullReversal ? 'Void' : 'Partially Reversed';
    receipt.void_at = now;
    receipt.void_by = accountantName;
    receipt.void_reason = reason.trim();
    receipt.credit_note_number = creditNoteNumber;

    if (!receipt.reversals) receipt.reversals = [];
    receipt.reversals.push({
      id: `rev-${Date.now()}`,
      credit_note_number: creditNoteNumber,
      amount: reverseAmount,
      reason: reason.trim(),
      reversed_by: accountantUserId,
      reversed_by_name: accountantName,
      reversed_at: now,
    });

    // 1. Mark associated payment as Voided / Failed and sync dual status (B07)
    const studentPayment = (store.studentPayments || []).find(
      (sp) => sp.id === receipt.payment_id || sp.receipt_number === receipt.receipt_number
    );
    if (studentPayment) {
      if (isFullReversal) {
        studentPayment.status = 'Voided';
        studentPayment.verification_status = 'Rejected';
      }
      studentPayment.notes = `Reversed ₹${reverseAmount} via Credit Note ${creditNoteNumber}: ${reason}`;
    }

    const legacyPayment = (store.payments || []).find(
      (p) => p.id === receipt.payment_id || p.receipt_number === receipt.receipt_number
    );
    if (legacyPayment) {
      if (isFullReversal) {
        legacyPayment.status = 'Refunded';
      }
      legacyPayment.notes = `Reversed ₹${reverseAmount} via Credit Note ${creditNoteNumber}: ${reason}`;
    }

    // 2. Reverse balances on StudentFee & StudentFeeAccount (skip for Server Fee / Rejoining Fee)
    const isAddonReversal = isNonCourseAddonPayment(studentPayment || receipt);
    const fee = studentPayment
      ? (store.studentFees || []).find((f) => f.id === studentPayment.fee_id)
      : (store.studentFees || []).find((f) => f.student_id === receipt.student_id);

    if (fee && !isAddonReversal) {
      fee.paid_amount = Math.max(0, Number((fee.paid_amount - reverseAmount).toFixed(2)));
      fee.outstanding_amount = Number((fee.final_payable - fee.paid_amount).toFixed(2));
      fee.updated_at = now;
    }

    const feeAccount = (store.feeAccounts || []).find((fa) => fa.student_id === receipt.student_id);
    if (feeAccount && !isAddonReversal) {
      const netPayable = feeAccount.net_payable ?? (feeAccount.paid_amount + feeAccount.outstanding_amount);
      feeAccount.paid_amount = Math.max(0, Number((feeAccount.paid_amount - reverseAmount).toFixed(2)));
      feeAccount.outstanding_amount = Number((netPayable - feeAccount.paid_amount).toFixed(2));
      feeAccount.status = feeAccount.paid_amount === 0 ? 'Unpaid' : 'Partially Paid';
      feeAccount.updated_at = now;
    }

    const student = (store.students || []).find((s) => s.id === receipt.student_id);
    if (student && !isAddonReversal) {
      student.paid_amount = Math.max(0, Number(((student.paid_amount || 0) - reverseAmount).toFixed(2)));
      student.outstanding_amount = Number(((student.outstanding_amount || 0) + reverseAmount).toFixed(2));
      student.updated_at = now;
    }

    if (fee && fee.outstanding_amount > 0 && studentPayment?.previous_due_date) {
      const priorDue = fee.next_due_date ?? null;
      fee.next_due_date = studentPayment.previous_due_date;
      fee.first_due_date = studentPayment.previous_due_date;
      if (feeAccount) {
        feeAccount.next_due_date = studentPayment.previous_due_date;
        feeAccount.due_date = studentPayment.previous_due_date;
      }
      const linkedAdmission = (store.admissions || []).find(
        (a) =>
          a.id === fee.enrollment_id ||
          (student?.admission_id && a.id === student.admission_id) ||
          (fee.admission_number && a.admission_number === fee.admission_number)
      );
      if (linkedAdmission) {
        linkedAdmission.fee_due_date = studentPayment.previous_due_date;
      }
      if (!store.auditLogs) store.auditLogs = [];
      store.auditLogs.unshift({
        id: `audit-due-rev-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        tenant_id: tenantId(fee),
        user_id: accountantUserId,
        user_name: accountantName,
        user_role: 'accountant',
        action: 'PAYMENT_DUE_DATE_UPDATED',
        module: 'Finance',
        record_id: fee.id,
        old_value: { next_due_date: priorDue },
        new_value: { next_due_date: studentPayment.previous_due_date, credit_note: creditNoteNumber, reason: 'Payment reversed' },
        created_at: now,
      });
    }

    // 3. Reconcile Linked Installment (G06 fix)
    const linkedInstallmentId = studentPayment?.installment_id || (legacyPayment as any)?.installment_id;
    if (linkedInstallmentId && store.installments) {
      const targetInst = store.installments.find(
        (i) =>
          i.id === linkedInstallmentId &&
          (i.student_id === receipt.student_id ||
            i.fee_account_id === feeAccount?.id ||
            (fee && (i.fee_account_id === fee.id || (i as any).student_fee_id === fee.id)))
      );
      if (targetInst) {
        targetInst.paid_amount = Math.max(0, Number(((targetInst.paid_amount || 0) - reverseAmount).toFixed(2)));
        targetInst.status = targetInst.paid_amount >= targetInst.amount ? 'Paid' : targetInst.paid_amount > 0 ? 'Partial' : 'Pending';
        if (targetInst.status !== 'Paid') {
          targetInst.paid_date = undefined;
        }
      }
    }

    // 4. Record Credit Note entry in Student Financial Ledger
    this.recordLedgerEntry({
      student_id: receipt.student_id,
      entry_date: now.split('T')[0],
      entry_type: 'Credit Note',
      fee_category: fee?.fee_category || 'Tuition Fee',
      reference_type: 'Credit Note',
      reference_id: creditNoteNumber,
      debit: reverseAmount,
      credit: 0,
      description: `Credit Note ${creditNoteNumber} issued for ${isFullReversal ? 'voided' : 'partially reversed'} receipt ${receipt.receipt_number} (Reversed: ₹${reverseAmount}): ${reason}`,
      recorded_by: accountantUserId,
    });

    // 5. Re-evaluate onboarding financial clearance (B07)
    const studentCase = (store.onboardingCases || []).find(
      (c) => c.student_id === receipt.student_id && tenantId(c) === tenantId(receipt)
    );
    if (studentCase && studentCase.checklist?.fee_clearance_verification) {
      const remainingVerified = (store.studentPayments || [])
        .filter((sp) => sp.student_id === receipt.student_id && sp.verification_status === 'Verified' && sp.status === 'Approved')
        .reduce((sum, p) => sum + p.amount_paid, 0);
      const feePayable = fee ? fee.final_payable : 0;
      const minThresholdPct = store.financeSettings?.minimum_down_payment_percent ?? 50;
      const minClearance = feePayable > 0 ? (feePayable * minThresholdPct) / 100 : 0;
      if (feePayable > 0 && remainingVerified < minClearance) {
        studentCase.checklist.fee_clearance_verification.completed = false;
        studentCase.checklist.fee_clearance_verification.notes = `Financial clearance revoked: receipt ${receipt.receipt_number} voided via Credit Note ${creditNoteNumber}. Verified paid (₹${remainingVerified}) below threshold (₹${minClearance}).`;
      }
    }

    store.reconcileDualLedgers();
    store.persist();

    return { receipt, creditNoteNumber, reversedAmount: reverseAmount };
  }
}

export const feeWorkflowService = new FeeWorkflowService();
