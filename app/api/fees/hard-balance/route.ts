import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticatePaymentRequest } from '@/lib/auth/payment-session';
import { tenantId } from '@/lib/auth/tenant';
import { store } from '@/lib/services/data-store';
import { paymentTransaction } from '@/lib/services/payment-workflow-transaction';
import { paymentNotification } from '@/lib/services/payment-events';
import { emitSyncEvent } from '@/lib/services/sync-events';
import { isLiveSupabaseEnabled } from '@/lib/supabase/db';
import { createAdminClient } from '@/lib/supabase/admin';
import { PROFILE_AUTH_COLUMNS } from '@/lib/db/projections';
import { getTodayInInstituteTimezone } from '@/lib/utils/schedule-date';
import type { StudentFeeAccount, UserProfile } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ymdSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format.')
  .refine(
    (v) => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v,
    'Please enter a valid calendar date.'
  );

const commandSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('revise_due_date'),
    student_id: z.string().min(1),
    fee_account_id: z.string().optional(),
    new_due_date: ymdSchema,
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal('set_rejoin_date'),
    student_id: z.string().min(1),
    fee_account_id: z.string().optional(),
    rejoin_date: ymdSchema,
    notes: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal('close_hard_balance'),
    student_id: z.string().min(1),
    fee_account_id: z.string().optional(),
    reason: z.string().trim().max(500).optional(),
  }),
]);

function findTargetFeeAccount(
  studentId: string,
  feeAccountId: string | undefined,
  actorTenant: string
): StudentFeeAccount | undefined {
  const accounts = (store.feeAccounts || []).filter((fa) => tenantId(fa) === actorTenant);
  if (feeAccountId) {
    const exact = accounts.find((fa) => fa.id === feeAccountId);
    if (exact) return exact;
  }
  return accounts.find((fa) => fa.student_id === studentId);
}

export async function POST(request: NextRequest) {
  try {
    const actor = await authenticatePaymentRequest(request);
    const body = commandSchema.parse(await request.json());
    const actorTenant = tenantId(actor);

    const allowedRoles =
      body.action === 'revise_due_date'
        ? ['super_admin', 'admin', 'accountant', 'counsellor', 'counsellor_lead']
        : ['super_admin', 'admin', 'counsellor', 'counsellor_lead'];

    if (!allowedRoles.includes(actor.role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: You are not authorized for this Hard Balance action.' },
        { status: 403 }
      );
    }

    // Load active onboarding_team profiles from Supabase if live mode is enabled
    let extraOnboardingUsers: UserProfile[] = [];
    if (body.action === 'revise_due_date' && isLiveSupabaseEnabled()) {
      try {
        const db = createAdminClient();
        const { data: profiles } = await db
          .from('profiles')
          .select(PROFILE_AUTH_COLUMNS)
          .eq('role', 'onboarding_team')
          .eq('is_active', true);
        if (Array.isArray(profiles)) {
          extraOnboardingUsers = (profiles as UserProfile[]).filter(
            (u) => tenantId(u) === actorTenant
          );
        }
      } catch (err) {
        console.warn('[hard-balance] Failed to load onboarding_team profiles:', err);
      }
    }

    // Fast direct Supabase path for revise_due_date to avoid full-store hydration timeout
    if (body.action === 'revise_due_date' && isLiveSupabaseEnabled()) {
      const todayYmd = getTodayInInstituteTimezone();
      if (body.new_due_date <= todayYmd) {
        return NextResponse.json(
          { success: false, error: 'Revised due date must be a future date (after today).' },
          { status: 400 }
        );
      }

      const db = createAdminClient();
      const [stuRes, faRes] = await Promise.all([
        db
          .from('students')
          .select('id, full_name, course_name, admission_id, tenant_id')
          .eq('id', body.student_id)
          .eq('tenant_id', actorTenant)
          .maybeSingle(),
        body.fee_account_id
          ? db
              .from('student_fee_accounts')
              .select('id, student_id, admission_id, course_name, outstanding_amount, next_due_date, due_date, due_date_revised_count, hard_balance_status, hard_balance_entered_at, hard_balance_reason, tenant_id')
              .eq('id', body.fee_account_id)
              .eq('tenant_id', actorTenant)
              .maybeSingle()
          : db
              .from('student_fee_accounts')
              .select('id, student_id, admission_id, course_name, outstanding_amount, next_due_date, due_date, due_date_revised_count, hard_balance_status, hard_balance_entered_at, hard_balance_reason, tenant_id')
              .eq('student_id', body.student_id)
              .eq('tenant_id', actorTenant)
              .maybeSingle(),
      ]);

      const studentRow = stuRes.data as any;
      const faRow = faRes.data as any;
      if (!studentRow) {
        return NextResponse.json({ success: false, error: 'Student record not found.' }, { status: 400 });
      }
      if (!faRow) {
        return NextResponse.json({ success: false, error: 'Student fee account not found.' }, { status: 400 });
      }
      if (Number(faRow.outstanding_amount || 0) <= 0) {
        return NextResponse.json(
          { success: false, error: 'Cannot revise due date for a fully paid student.' },
          { status: 400 }
        );
      }

      const nowIso = new Date().toISOString();
      const oldDueDate = faRow.next_due_date || faRow.due_date || null;
      const wasAlreadyHardBalance = faRow.hard_balance_status === 'Active';
      const nextRevisionCount = Number(faRow.due_date_revised_count || 0) + 1;
      const shouldMoveToHardBalance = nextRevisionCount > 3;
      const nextHbStatus = shouldMoveToHardBalance ? 'Active' : faRow.hard_balance_status;
      const nextHbEnteredAt = shouldMoveToHardBalance
        ? faRow.hard_balance_entered_at || nowIso
        : faRow.hard_balance_entered_at;
      const nextHbReason = shouldMoveToHardBalance
        ? body.reason?.trim() || `Fee due date revised ${nextRevisionCount} times`
        : faRow.hard_balance_reason;

      const faUpdatePayload: Record<string, any> = {
        next_due_date: body.new_due_date,
        due_date: body.new_due_date,
        due_date_revised_count: nextRevisionCount,
        updated_at: nowIso,
      };
      if (shouldMoveToHardBalance) {
        faUpdatePayload.hard_balance_status = 'Active';
        faUpdatePayload.hard_balance_entered_at = nextHbEnteredAt;
        faUpdatePayload.hard_balance_reason = nextHbReason;
      }

      const admIdToUpdate = faRow.admission_id || studentRow.admission_id;
      const writePromises: PromiseLike<any>[] = [
        db.from('student_fee_accounts').update(faUpdatePayload).eq('id', faRow.id),
      ];
      if (admIdToUpdate) {
        writePromises.push(
          db
            .from('admissions')
            .update({ fee_due_date: body.new_due_date, updated_at: nowIso })
            .eq('id', admIdToUpdate)
        );
      }
      writePromises.push(
        db.from('audit_logs').insert({
          id: crypto.randomUUID(),
          tenant_id: actorTenant,
          user_id: actor.id,
          user_name: actor.full_name,
          user_role: actor.role,
          module: shouldMoveToHardBalance ? 'Hard Balance' : 'Accounts & Finance',
          action: shouldMoveToHardBalance ? 'DUE_DATE_REVISED_HARD_BALANCE' : 'DUE_DATE_REVISED',
          record_id: faRow.id,
          old_value: { next_due_date: oldDueDate, due_date_revised_count: nextRevisionCount - 1 },
          new_value: {
            next_due_date: body.new_due_date,
            due_date_revised_count: nextRevisionCount,
            hard_balance_status: nextHbStatus || 'None',
            moved_to_hard_balance: shouldMoveToHardBalance,
            reason: body.reason?.trim() || null,
          },
          created_at: nowIso,
        })
      );

      await Promise.all(writePromises);

      // Keep in-memory store in sync if already hydrated
      const memFa = findTargetFeeAccount(studentRow.id, faRow.id, actorTenant);
      if (memFa) {
        memFa.next_due_date = body.new_due_date;
        memFa.due_date = body.new_due_date;
        memFa.due_date_revised_count = nextRevisionCount;
        memFa.updated_at = nowIso;
        if (shouldMoveToHardBalance) {
          memFa.hard_balance_status = 'Active';
          memFa.hard_balance_entered_at = nextHbEnteredAt;
          memFa.hard_balance_reason = nextHbReason;
        }
      }

      if (shouldMoveToHardBalance && !wasAlreadyHardBalance && extraOnboardingUsers.length > 0) {
        const courseName = faRow.course_name || studentRow.course_name || 'Course';
        const notifMsg = `${studentRow.full_name} (${courseName}) fee due date was revised ${nextRevisionCount} times (to ${body.new_due_date}) and moved to Hard Balance.`;
        for (const recipient of extraOnboardingUsers) {
          paymentNotification(
            recipient,
            'Student Moved to Hard Balance',
            notifMsg,
            `/students/${studentRow.id}`,
            `hard-balance:${studentRow.id}:${nowIso}`
          );
        }
      }

      emitSyncEvent('payments', 'updated', {
        entity_id: body.student_id,
        tenant_id: actorTenant,
        actor_id: actor.id,
      });

      return NextResponse.json({
        success: true,
        feeAccount: { ...faRow, ...faUpdatePayload },
        movedToHardBalance: shouldMoveToHardBalance,
        dueDateRevisedCount: nextRevisionCount,
      });
    }

    const result = await paymentTransaction(actor, async () => {
      const student = (store.students || []).find(
        (s) => s.id === body.student_id && tenantId(s) === actorTenant
      );
      if (!student) {
        throw new Error('Student record not found.');
      }

      const feeAccount = findTargetFeeAccount(student.id, body.fee_account_id, actorTenant);
      if (!feeAccount) {
        throw new Error('Student fee account not found.');
      }

      const linkedFees = (store.studentFees || []).filter(
        (sf) =>
          tenantId(sf) === actorTenant &&
          (sf.fee_account_id === feeAccount.id || sf.student_id === student.id)
      );
      const linkedAdmission = (store.admissions || []).find(
        (a) =>
          tenantId(a) === actorTenant &&
          (a.id === feeAccount.admission_id ||
            a.id === student.admission_id ||
            a.student_id === student.id)
      );

      const nowIso = new Date().toISOString();

      if (body.action === 'revise_due_date') {
        if ((feeAccount.outstanding_amount || 0) <= 0) {
          throw new Error('Cannot revise due date for a fully paid student.');
        }
        const todayYmd = getTodayInInstituteTimezone();
        if (body.new_due_date <= todayYmd) {
          throw new Error('Revised due date must be a future date (after today).');
        }

        const oldDueDate = feeAccount.next_due_date || feeAccount.due_date || null;
        const wasAlreadyHardBalance = feeAccount.hard_balance_status === 'Active';
        const nextRevisionCount = (feeAccount.due_date_revised_count || 0) + 1;
        const shouldMoveToHardBalance = nextRevisionCount > 3;

        feeAccount.next_due_date = body.new_due_date;
        feeAccount.due_date = body.new_due_date;
        feeAccount.due_date_revised_count = nextRevisionCount;
        feeAccount.updated_at = nowIso;

        if (shouldMoveToHardBalance) {
          feeAccount.hard_balance_status = 'Active';
          feeAccount.hard_balance_entered_at = feeAccount.hard_balance_entered_at || nowIso;
          feeAccount.hard_balance_reason =
            body.reason?.trim() || `Fee due date revised ${nextRevisionCount} times`;
        }

        for (const sf of linkedFees) {
          (sf as any).next_due_date = body.new_due_date;
          sf.first_due_date = body.new_due_date;
          sf.updated_at = nowIso;
        }
        if (linkedAdmission) {
          linkedAdmission.fee_due_date = body.new_due_date;
          linkedAdmission.updated_at = nowIso;
        }

        if (isLiveSupabaseEnabled()) {
          const db = createAdminClient();
          await db
            .from('student_fee_accounts')
            .update({ next_due_date: body.new_due_date, updated_at: nowIso })
            .eq('id', feeAccount.id);
        }

        let notifiedOnboardingCount = 0;
        if (shouldMoveToHardBalance && !wasAlreadyHardBalance) {
          const onboardingMap = new Map<string, UserProfile>();
          for (const u of store.users || []) {
            if (u.role === 'onboarding_team' && u.is_active !== false && tenantId(u) === actorTenant) {
              onboardingMap.set(u.id, u);
            }
          }
          for (const u of extraOnboardingUsers) {
            onboardingMap.set(u.id, u);
          }

          const courseName = feeAccount.course_name || student.course_name || 'Course';
          const notifMsg = `${student.full_name} (${courseName}) fee due date was revised ${nextRevisionCount} times (to ${body.new_due_date}) and moved to Hard Balance.`;
          for (const recipient of onboardingMap.values()) {
            paymentNotification(
              recipient,
              'Student Moved to Hard Balance',
              notifMsg,
              `/students/${student.id}`,
              `hard-balance:${student.id}:${nowIso}`
            );
          }
          notifiedOnboardingCount = onboardingMap.size;
        }

        if (!store.auditLogs) store.auditLogs = [];
        store.auditLogs.unshift({
          id: crypto.randomUUID(),
          tenant_id: actorTenant,
          user_id: actor.id,
          user_name: actor.full_name,
          user_role: actor.role,
          module: shouldMoveToHardBalance ? 'Hard Balance' : 'Accounts & Finance',
          action: shouldMoveToHardBalance ? 'DUE_DATE_REVISED_HARD_BALANCE' : 'DUE_DATE_REVISED',
          record_id: feeAccount.id,
          old_value: { next_due_date: oldDueDate, due_date_revised_count: nextRevisionCount - 1 },
          new_value: {
            next_due_date: body.new_due_date,
            due_date_revised_count: nextRevisionCount,
            hard_balance_status: feeAccount.hard_balance_status || 'None',
            moved_to_hard_balance: shouldMoveToHardBalance,
            reason: body.reason?.trim() || null,
            notified_onboarding_count: notifiedOnboardingCount,
          },
          created_at: nowIso,
        });

        return {
          feeAccount,
          movedToHardBalance: shouldMoveToHardBalance,
          dueDateRevisedCount: nextRevisionCount,
          notifiedOnboardingCount,
        };
      }

      if (body.action === 'set_rejoin_date') {
        feeAccount.hard_balance_status = 'Wants to Rejoin';
        feeAccount.hard_balance_entered_at = feeAccount.hard_balance_entered_at || nowIso;
        feeAccount.rejoin_reminder_date = body.rejoin_date;
        if (body.notes?.trim()) {
          feeAccount.hard_balance_reason = body.notes.trim();
        }
        feeAccount.updated_at = nowIso;

        if (!store.auditLogs) store.auditLogs = [];
        store.auditLogs.unshift({
          id: crypto.randomUUID(),
          tenant_id: actorTenant,
          user_id: actor.id,
          user_name: actor.full_name,
          user_role: actor.role,
          module: 'Hard Balance',
          action: 'HARD_BALANCE_REJOIN_SCHEDULED',
          record_id: feeAccount.id,
          old_value: {},
          new_value: {
            hard_balance_status: 'Wants to Rejoin',
            rejoin_reminder_date: body.rejoin_date,
          },
          created_at: nowIso,
        });

        return { feeAccount };
      }

      // action === 'close_hard_balance'
      feeAccount.hard_balance_status = 'Closed';
      feeAccount.hard_balance_entered_at = feeAccount.hard_balance_entered_at || nowIso;
      feeAccount.hard_balance_closed_at = nowIso;
      feeAccount.hard_balance_closed_reason = body.reason?.trim() || 'Does not want to rejoin';
      feeAccount.updated_at = nowIso;

      if (!store.auditLogs) store.auditLogs = [];
      store.auditLogs.unshift({
        id: crypto.randomUUID(),
        tenant_id: actorTenant,
        user_id: actor.id,
        user_name: actor.full_name,
        user_role: actor.role,
        module: 'Hard Balance',
        action: 'HARD_BALANCE_CLOSED',
        record_id: feeAccount.id,
        old_value: {},
        new_value: {
          hard_balance_status: 'Closed',
          reason: feeAccount.hard_balance_closed_reason,
        },
        created_at: nowIso,
      });

      return { feeAccount };
    });

    emitSyncEvent('payments', 'updated', {
      entity_id: body.student_id,
      tenant_id: actorTenant,
      actor_id: actor.id,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    const message = error?.message || 'Failed to update Hard Balance status.';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

