import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { ADMISSION_DETAIL_COLUMNS } from '@/lib/db/projections';
import { NextRequest, NextResponse } from 'next/server';
import { store } from '@/lib/services/data-store';
import {
  ADMISSION_READ_ROLES,
  resolveAdmissionScope,
  assertAdmissionAccess,
} from '@/lib/auth/admission-access';
import { isLiveSupabaseEnabled, createClient } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { recordAuditLog } from '@/lib/services/audit-service';
import {
  AdmissionUpdateError,
  getAdmissionEditBundle,
  updateStudentAdmissionAndConvert,
} from '@/lib/services/admission-update-service';
import type { Admission } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (!ADMISSION_READ_ROLES.includes(actor.role as any)) {
      throw new Error('Forbidden: Admission access required.');
    }

    const rawId = (await params)?.id;
    if (!rawId || !rawId.trim()) {
      return NextResponse.json(
        { success: false, error: 'Admission ID or admission number is required' },
        { status: 400 }
      );
    }

    const cleanId = rawId.trim();
    const bundle = await getAdmissionEditBundle(cleanId, actor);

    return NextResponse.json(
      {
        success: true,
        admission: bundle.admission,
        student: bundle.student,
        consultant_id: bundle.consultant_id,
        consultant_name: bundle.consultant_name,
        feeSummary: bundle.feeSummary,
        conversionHistory: bundle.conversionHistory,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    if (error instanceof AdmissionUpdateError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    const message = error instanceof Error ? error.message : 'Admission access denied.';
    return NextResponse.json(
      { success: false, error: message },
      {
        status: message.startsWith('Unauthorized')
          ? 401
          : message.startsWith('Forbidden')
          ? 403
          : 500,
      }
    );
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await authenticatePaymentRequest(request);
    const rawId = (await params)?.id;
    const cleanId = rawId?.trim();
    if (!cleanId) {
      return NextResponse.json(
        { success: false, error: 'Admission ID is required.' },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const result = await paymentTransaction(actor, async () => {
      return await updateStudentAdmissionAndConvert({
        admissionId: cleanId,
        payload: body,
        actor,
      });
    });

    return NextResponse.json(
      {
        success: true,
        message: result.converted
          ? `Admission updated and converted (${result.previousTrainingType} -> ${result.newTrainingType}).`
          : 'Student admission updated successfully.',
        ...result,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error: any) {
    if (error instanceof AdmissionUpdateError) {
      return NextResponse.json(
        { success: false, error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    const message = error instanceof Error ? error.message : 'Failed to update student admission.';
    const status = message.startsWith('Unauthorized')
      ? 401
      : message.startsWith('Forbidden')
      ? 403
      : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await authenticatePaymentRequest(request);
    if (actor.role !== 'super_admin') {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Super Administrators can edit discounts after admission.' },
        { status: 403 }
      );
    }

    const rawId = (await params)?.id;
    const cleanId = rawId?.trim();
    if (!cleanId) {
      return NextResponse.json(
        { success: false, error: 'Admission ID is required.' },
        { status: 400 }
      );
    }

    const body = await request.json();
    const rawDiscount = Number(body.discount);
    const discountReason = typeof body.discount_reason === 'string' ? body.discount_reason.trim() : '';

    if (!Number.isFinite(rawDiscount) || rawDiscount < 0) {
      return NextResponse.json(
        { success: false, error: 'Discount must be a valid non-negative number.' },
        { status: 400 }
      );
    }

    const updated = await paymentTransaction(actor, async () => {
      const admission = store.admissions.find(
        (a) =>
          a.id.toLowerCase() === cleanId.toLowerCase() ||
          a.admission_number.toLowerCase() === cleanId.toLowerCase() ||
          a.student_id?.toLowerCase() === cleanId.toLowerCase()
      );
      if (!admission) {
        throw new Error(`Admission "${cleanId}" not found.`);
      }

      const courseFee = Number(admission.course_fee || 0);
      if (rawDiscount > courseFee) {
        throw new Error(`Discount (${rawDiscount}) cannot exceed course fee (${courseFee}).`);
      }

      const newNetPayable = Number((courseFee - rawDiscount).toFixed(2));
      const matchingStudent = store.students.find(
        (s) => s.admission_id === admission.id || s.id === admission.student_id
      );
      const feeAccount = store.feeAccounts.find(
        (fa) =>
          fa.admission_id === admission.id ||
          (matchingStudent && fa.student_id === matchingStudent.id)
      );
      const studentFee = store.studentFees.find(
        (sf) => matchingStudent && sf.student_id === matchingStudent.id
      );

      const alreadyPaid = Number(
        studentFee?.paid_amount ?? feeAccount?.paid_amount ?? matchingStudent?.paid_amount ?? 0
      );
      if (newNetPayable < alreadyPaid) {
        throw new Error(
          `Net payable (${newNetPayable}) cannot be less than already paid amount (${alreadyPaid}).`
        );
      }

      const oldDiscount = Number(admission.discount || 0);
      const oldNetPayable = Number(admission.net_payable || 0);
      const newOutstanding = Math.max(0, Number((newNetPayable - alreadyPaid).toFixed(2)));
      const now = new Date().toISOString();

      admission.discount = rawDiscount;
      admission.net_payable = newNetPayable;
      admission.updated_at = now;

      if (matchingStudent) {
        matchingStudent.total_fee = newNetPayable;
        matchingStudent.outstanding_amount = newOutstanding;
        matchingStudent.updated_at = now;
      }

      if (feeAccount) {
        feeAccount.discount = rawDiscount;
        feeAccount.net_payable = newNetPayable;
        feeAccount.outstanding_amount = newOutstanding;
        feeAccount.updated_at = now;
      }

      if (studentFee) {
        studentFee.discount_amount = rawDiscount;
        studentFee.discount_percentage =
          courseFee > 0 ? Number(((rawDiscount / courseFee) * 100).toFixed(2)) : 0;
        studentFee.final_payable = newNetPayable;
        studentFee.outstanding_amount = newOutstanding;
        if (discountReason) {
          studentFee.discount_reason = discountReason;
        }
        studentFee.updated_at = now;
      }

      store.reconcileDualLedgers();
      store.persistSync();

      if (isLiveSupabaseEnabled()) {
        try {
          const admin = createAdminClient();
          await admin
            .from('admissions')
            .update({ discount: rawDiscount, net_payable: newNetPayable, updated_at: now })
            .eq('id', admission.id);
          if (matchingStudent) {
            await admin
              .from('students')
              .update({
                total_fee: newNetPayable,
                outstanding_amount: newOutstanding,
                updated_at: now,
              })
              .eq('id', matchingStudent.id);
          }
        } catch (err) {
          console.warn('[AdmissionsPatchDiscount] Supabase mirror warning:', err);
        }
      }

      await recordAuditLog({
        user_id: actor.id,
        user_name: actor.full_name || 'Super Admin',
        user_role: actor.role,
        action: 'DISCOUNT_EDITED_POST_ADMISSION',
        module: 'FINANCE',
        record_id: admission.id,
        old_value: { discount: oldDiscount, net_payable: oldNetPayable },
        new_value: { discount: rawDiscount, net_payable: newNetPayable, reason: discountReason || undefined },
      });

      return { admission, net_payable: newNetPayable, outstanding_amount: newOutstanding };
    });

    return NextResponse.json(
      { success: true, ...updated },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error: any) {
    const message = error instanceof Error ? error.message : 'Failed to update discount.';
    const status = message.startsWith('Unauthorized')
      ? 401
      : message.startsWith('Forbidden')
      ? 403
      : message.includes('not found')
      ? 404
      : 400;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
